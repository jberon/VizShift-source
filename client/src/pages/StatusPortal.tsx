import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { MigrationPhase as SchemaMigrationPhase, ConversionJob } from "@shared/schema";
import { ExportButtons } from "@/components/ExportButtons";
import {
  BarChart3,
  CheckCircle,
  Clock,
  AlertTriangle,
  Target,
  Users,
  Database,
  TrendingUp,
  Calendar,
  Bell,
  Activity,
  Shield,
  Zap,
  AlertCircle,
  ChevronRight,
  RefreshCw,
  FileText,
  Milestone,
  XCircle,
} from "lucide-react";

type PhaseStatus = "not-started" | "in-progress" | "completed" | "blocked";
type MigrationStatus = "pending" | "in-progress" | "completed" | "blocked";

interface Phase {
  id: string;
  name: string;
  status: PhaseStatus;
  progress: number;
  startDate: string;
  endDate: string;
}

interface ActiveMigration {
  id: string;
  name: string;
  department: string;
  status: MigrationStatus;
  progress: number;
  owner: string;
}

interface MilestoneItem {
  id: string;
  name: string;
  date: string;
  status: "upcoming" | "completed" | "at-risk";
}

interface ActivityItem {
  id: string;
  message: string;
  timestamp: string;
  type: "success" | "info" | "warning" | "error";
}

interface RiskItem {
  id: string;
  title: string;
  severity: "high" | "medium" | "low";
  mitigation: string;
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  date: string;
  priority: "high" | "normal";
}

const demoPhases: Phase[] = [
  { id: "1", name: "Discovery", status: "completed", progress: 100, startDate: "2025-10-01", endDate: "2025-10-31" },
  { id: "2", name: "Planning", status: "completed", progress: 100, startDate: "2025-11-01", endDate: "2025-11-30" },
  { id: "3", name: "Development", status: "in-progress", progress: 68, startDate: "2025-12-01", endDate: "2026-02-28" },
  { id: "4", name: "Testing", status: "in-progress", progress: 35, startDate: "2026-01-15", endDate: "2026-03-15" },
  { id: "5", name: "Deployment", status: "not-started", progress: 0, startDate: "2026-03-01", endDate: "2026-04-15" },
  { id: "6", name: "Hypercare", status: "not-started", progress: 0, startDate: "2026-04-16", endDate: "2026-05-15" },
];

const demoActiveMigrations: ActiveMigration[] = [
  { id: "1", name: "Sales Executive Dashboard", department: "Sales", status: "in-progress", progress: 75, owner: "John Smith" },
  { id: "2", name: "Finance Monthly Report", department: "Finance", status: "in-progress", progress: 45, owner: "Sarah Johnson" },
  { id: "3", name: "HR Analytics Portal", department: "HR", status: "completed", progress: 100, owner: "Mike Wilson" },
  { id: "4", name: "Operations KPI Tracker", department: "Operations", status: "blocked", progress: 20, owner: "Emily Davis" },
  { id: "5", name: "Marketing Campaign Metrics", department: "Marketing", status: "pending", progress: 0, owner: "Chris Brown" },
  { id: "6", name: "Supply Chain Dashboard", department: "Supply Chain", status: "in-progress", progress: 60, owner: "Lisa Anderson" },
];

const demoMilestones: MilestoneItem[] = [
  { id: "1", name: "Wave 1 UAT Complete", date: "2026-02-01", status: "completed" },
  { id: "2", name: "Wave 2 Development Complete", date: "2026-02-15", status: "at-risk" },
  { id: "3", name: "Security Audit Sign-off", date: "2026-02-28", status: "upcoming" },
  { id: "4", name: "Pilot Go-Live", date: "2026-03-15", status: "upcoming" },
  { id: "5", name: "Full Production Deployment", date: "2026-04-01", status: "upcoming" },
];

const demoActivityFeed: ActivityItem[] = [
  { id: "1", message: "Sales Executive Dashboard passed UAT testing", timestamp: "2 hours ago", type: "success" },
  { id: "2", message: "New data source connection established for Finance", timestamp: "4 hours ago", type: "info" },
  { id: "3", message: "Operations KPI Tracker blocked - awaiting data access approval", timestamp: "6 hours ago", type: "warning" },
  { id: "4", message: "Wave 1 training session completed with 45 attendees", timestamp: "1 day ago", type: "success" },
  { id: "5", message: "Security review completed for HR Analytics Portal", timestamp: "1 day ago", type: "success" },
  { id: "6", message: "Performance benchmark baseline established", timestamp: "2 days ago", type: "info" },
];

const demoRisks: RiskItem[] = [
  { id: "1", title: "Data access delays for Operations team", severity: "high", mitigation: "Escalated to IT leadership, expected resolution in 3 days" },
  { id: "2", title: "Complex expression translations in Finance reports", severity: "medium", mitigation: "Additional developer resources allocated" },
  { id: "3", title: "User adoption concerns in Marketing dept", severity: "low", mitigation: "Extra training sessions scheduled" },
];

const demoNotifications: NotificationItem[] = [
  { id: "1", title: "Weekly Status Update", message: "Migration on track. 68% of Wave 2 dashboards converted.", date: "Today", priority: "normal" },
  { id: "2", title: "Action Required", message: "Please review and approve the security configurations for Wave 2.", date: "Yesterday", priority: "high" },
  { id: "3", title: "Milestone Achievement", message: "Wave 1 UAT successfully completed ahead of schedule.", date: "Jan 25", priority: "normal" },
];

const demoMetrics = {
  overallProgress: 62,
  dashboardsMigrated: 47,
  totalDashboards: 124,
  dataSourcesConnected: 18,
  totalDataSources: 24,
  usersTrained: 156,
  totalUsers: 320,
  conversionAccuracy: 98.5,
  performanceImprovement: 34,
  avgLoadTime: 2.3,
  previousLoadTime: 3.5,
};

function getStatusBadge(status: PhaseStatus | MigrationStatus) {
  switch (status) {
    case "completed":
      return <Badge variant="default" className="bg-green-500" data-testid={`badge-status-${status}`}><CheckCircle className="w-3 h-3 mr-1" />Completed</Badge>;
    case "in-progress":
      return <Badge variant="default" className="bg-blue-500" data-testid={`badge-status-${status}`}><Clock className="w-3 h-3 mr-1" />In Progress</Badge>;
    case "not-started":
      return <Badge variant="secondary" data-testid={`badge-status-${status}`}><Clock className="w-3 h-3 mr-1" />Not Started</Badge>;
    case "blocked":
      return <Badge variant="destructive" data-testid={`badge-status-${status}`}><XCircle className="w-3 h-3 mr-1" />Blocked</Badge>;
    case "pending":
      return <Badge variant="outline" data-testid={`badge-status-${status}`}><Clock className="w-3 h-3 mr-1" />Pending</Badge>;
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

function getMilestoneStatusColor(status: "upcoming" | "completed" | "at-risk") {
  switch (status) {
    case "completed": return "text-green-500";
    case "at-risk": return "text-orange-500";
    case "upcoming": return "text-blue-500";
  }
}

function getActivityIcon(type: "success" | "info" | "warning" | "error") {
  switch (type) {
    case "success": return <CheckCircle className="w-4 h-4 text-green-500" />;
    case "info": return <Activity className="w-4 h-4 text-blue-500" />;
    case "warning": return <AlertTriangle className="w-4 h-4 text-orange-500" />;
    case "error": return <XCircle className="w-4 h-4 text-red-500" />;
  }
}

function getSeverityBadge(severity: "high" | "medium" | "low") {
  switch (severity) {
    case "high":
      return <Badge variant="destructive">High</Badge>;
    case "medium":
      return <Badge variant="default" className="bg-orange-500">Medium</Badge>;
    case "low":
      return <Badge variant="secondary">Low</Badge>;
  }
}

export default function StatusPortal() {
  const { isDemoMode, toggleDemoMode, isLocked: isDemoLocked } = useDemoMode();

  const { data: rawPhases } = useQuery<SchemaMigrationPhase[]>({
    queryKey: ["/api/migration-phases"],
  });

  const { data: rawJobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const phases = (rawPhases?.length
    ? rawPhases.map((p, i) => ({
        id: p.id,
        name: p.name,
        status: (p.status === "in_progress" ? "in-progress" : p.status === "planning" ? "not-started" : p.status === "on_hold" ? "blocked" : p.status === "validation" ? "in-progress" : "completed") as "pending" | "completed" | "in-progress" | "blocked" | "not-started",
        progress: p.status === "completed" ? 100 : p.status === "in_progress" || p.status === "validation" ? 50 : 0,
        startDate: (p.targetStartDate ?? p.actualStartDate ?? p.createdAt) ? new Date((p.targetStartDate ?? p.actualStartDate ?? p.createdAt) as Date).toLocaleDateString() : "—",
        endDate: (p.targetEndDate ?? p.actualEndDate) ? new Date((p.targetEndDate ?? p.actualEndDate) as Date).toLocaleDateString() : "—",
        owner: p.owner ?? "Migration Team",
      }))
    : (isDemoMode ? demoPhases : []));
  const mapJobStatus = (s: string): "pending" | "completed" | "in-progress" | "blocked" | "not-started" => {
    if (s === "completed") return "completed";
    if (s === "failed") return "blocked";
    if (s === "pending") return "pending";
    return "in-progress";
  };
  const activeMigrations = rawJobs?.length
    ? rawJobs.map(j => ({
        id: j.id,
        name: j.name,
        department: "Healthcare",
        owner: "Migration Team",
        progress: j.progress ?? 0,
        status: mapJobStatus(j.status),
      }))
    : (isDemoMode ? demoActiveMigrations : []);
  const milestones = isDemoMode ? demoMilestones : [];
  const activityFeed = isDemoMode ? demoActivityFeed : [];
  const risks = isDemoMode ? demoRisks : [];
  const notifications = isDemoMode ? demoNotifications : [];
  const emptyMetrics: typeof demoMetrics = {
    overallProgress: 0,
    dashboardsMigrated: 0,
    totalDashboards: 0,
    dataSourcesConnected: 0,
    totalDataSources: 0,
    usersTrained: 0,
    totalUsers: 0,
    conversionAccuracy: 0,
    performanceImprovement: 0,
    avgLoadTime: 0,
    previousLoadTime: 0,
  };
  const metrics = isDemoMode ? demoMetrics : emptyMetrics;

  const exportRows = [
    ["Overall Progress", `${metrics.overallProgress}%`],
    ["Dashboards Migrated", `${metrics.dashboardsMigrated}/${metrics.totalDashboards}`],
    ["Data Sources Connected", `${metrics.dataSourcesConnected}/${metrics.totalDataSources}`],
    ["Users Trained", `${metrics.usersTrained}/${metrics.totalUsers}`],
    ["Conversion Accuracy", `${metrics.conversionAccuracy}%`],
    ["Performance Improvement", `${metrics.performanceImprovement}%`],
    ...phases.map(p => [`Phase: ${p.name}`, `${p.progress}% - ${p.status}`]),
    ...risks.map(r => [`Risk: ${r.title}`, `${r.severity} - ${r.mitigation}`]),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <BarChart3 className="h-8 w-8 text-primary" />
            Migration Status Portal
          </h1>
          <p className="text-sm md:text-base text-muted-foreground mt-1">
            Real-time migration progress for stakeholders
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isDemoLocked && (
            <div className="flex items-center gap-2">
              <Switch
                id="demo-toggle"
                checked={isDemoMode}
                onCheckedChange={toggleDemoMode}
                disabled
                data-testid="switch-demo-mode"
              />
              <Label htmlFor="demo-toggle" className="text-sm">Demo Mode</Label>
            </div>
          )}
          <Button variant="outline" size="sm" data-testid="button-refresh">
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
          <ExportButtons
            title="Migration Status Report"
            subtitle={`Generated on ${new Date().toLocaleDateString()}`}
            headers={["Metric", "Value"]}
            rows={exportRows}
            summaryData={[
              { label: "Overall Progress", value: `${metrics.overallProgress}%` },
              { label: "Dashboards Migrated", value: `${metrics.dashboardsMigrated}/${metrics.totalDashboards}` },
              { label: "Active Risks", value: risks.length },
            ]}
          />
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <Target className="h-5 w-5" />
            Overall Migration Progress
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-4xl font-bold text-primary" data-testid="text-overall-progress">{metrics.overallProgress}%</span>
              {isDemoMode && (
                <Badge variant="default" className="bg-blue-500" data-testid="badge-phase">Phase: Development & Testing</Badge>
              )}
            </div>
            <Progress value={metrics.overallProgress} className="h-4" data-testid="progress-overall" />
            <p className="text-sm text-muted-foreground">
              {metrics.dashboardsMigrated} of {metrics.totalDashboards} dashboards migrated
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Dashboards Migrated</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-dashboards-migrated">{metrics.dashboardsMigrated}</div>
            <p className="text-xs text-muted-foreground">of {metrics.totalDashboards} total</p>
            <Progress value={metrics.totalDashboards ? (metrics.dashboardsMigrated / metrics.totalDashboards) * 100 : 0} className="mt-2 h-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Data Sources Connected</CardTitle>
            <Database className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-data-sources">{metrics.dataSourcesConnected}</div>
            <p className="text-xs text-muted-foreground">of {metrics.totalDataSources} total</p>
            <Progress value={metrics.totalDataSources ? (metrics.dataSourcesConnected / metrics.totalDataSources) * 100 : 0} className="mt-2 h-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Users Trained</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-users-trained">{metrics.usersTrained}</div>
            <p className="text-xs text-muted-foreground">of {metrics.totalUsers} total</p>
            <Progress value={metrics.totalUsers ? (metrics.usersTrained / metrics.totalUsers) * 100 : 0} className="mt-2 h-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Conversion Accuracy</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-accuracy">{metrics.conversionAccuracy}%</div>
            <p className="text-xs text-muted-foreground">Target: 98%</p>
            <Progress value={metrics.conversionAccuracy} className="mt-2 h-2" />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Milestone className="h-5 w-5" />
              Phase Status
            </CardTitle>
            <CardDescription>Progress across all migration phases</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {phases.map((phase) => (
                <div key={phase.id} className="space-y-2" data-testid={`phase-${phase.id}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{phase.name}</span>
                    {getStatusBadge(phase.status)}
                  </div>
                  <Progress value={phase.progress} className="h-2" />
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{phase.startDate}</span>
                    <span>{phase.endDate}</span>
                  </div>
                </div>
              ))}
              {phases.length === 0 && (
                <p className="text-center text-muted-foreground py-4">No migration phases to display yet.</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Upcoming Milestones
            </CardTitle>
            <CardDescription>Key dates and deliverables</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {milestones.map((milestone) => (
                <div key={milestone.id} className="flex items-center justify-between py-2" data-testid={`milestone-${milestone.id}`}>
                  <div className="flex items-center gap-3">
                    <div className={`w-2 h-2 rounded-full ${getMilestoneStatusColor(milestone.status)} bg-current`} />
                    <div>
                      <p className="font-medium text-sm">{milestone.name}</p>
                      <p className="text-xs text-muted-foreground">{milestone.date}</p>
                    </div>
                  </div>
                  <Badge variant={milestone.status === "at-risk" ? "destructive" : milestone.status === "completed" ? "default" : "outline"}>
                    {milestone.status === "at-risk" ? "At Risk" : milestone.status === "completed" ? "Complete" : "Upcoming"}
                  </Badge>
                </div>
              ))}
              {milestones.length === 0 && (
                <p className="text-center text-muted-foreground py-4">No upcoming milestones to display yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5" />
            Active Migrations
          </CardTitle>
          <CardDescription>Current dashboard conversion status by department</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {activeMigrations.map((migration) => (
              <div key={migration.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border gap-3" data-testid={`migration-${migration.id}`}>
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium">{migration.name}</span>
                    <Badge variant="outline">{migration.department}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">Owner: {migration.owner}</p>
                </div>
                <div className="flex items-center gap-4">
                  <div className="w-32">
                    <Progress value={migration.progress} className="h-2" />
                    <p className="text-xs text-muted-foreground text-right mt-1">{migration.progress}%</p>
                  </div>
                  {getStatusBadge(migration.status)}
                </div>
              </div>
            ))}
            {activeMigrations.length === 0 && (
              <p className="text-center text-muted-foreground py-4">No active migrations to display yet.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5" />
              Success Metrics
            </CardTitle>
            <CardDescription>Performance and quality indicators</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Conversion Accuracy</p>
                  <p className="text-sm text-muted-foreground">Data fidelity score</p>
                </div>
                <span className="text-2xl font-bold text-green-600" data-testid="text-conversion-accuracy">{metrics.conversionAccuracy}%</span>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Performance Improvement</p>
                  <p className="text-sm text-muted-foreground">vs. Qlik baseline</p>
                </div>
                <span className="text-2xl font-bold text-green-600" data-testid="text-performance-improvement">+{metrics.performanceImprovement}%</span>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Avg Load Time</p>
                  <p className="text-sm text-muted-foreground">Previous: {metrics.previousLoadTime}s</p>
                </div>
                <span className="text-2xl font-bold" data-testid="text-load-time">{metrics.avgLoadTime}s</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-orange-600">
              <AlertTriangle className="h-5 w-5" />
              Risks & Blockers
            </CardTitle>
            <CardDescription>Issues requiring attention</CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[200px]">
              <div className="space-y-3">
                {risks.map((risk) => (
                  <div key={risk.id} className="p-3 rounded-lg border" data-testid={`risk-${risk.id}`}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-medium text-sm">{risk.title}</span>
                      {getSeverityBadge(risk.severity)}
                    </div>
                    <p className="text-xs text-muted-foreground">{risk.mitigation}</p>
                  </div>
                ))}
                {risks.length === 0 && (
                  <div className="text-center py-4">
                    <Shield className="h-8 w-8 mx-auto text-green-500 mb-2" />
                    <p className="text-muted-foreground">No active risks</p>
                  </div>
                )}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5" />
              Stakeholder Notifications
            </CardTitle>
            <CardDescription>Recent updates and alerts</CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[200px]">
              <div className="space-y-3">
                {notifications.map((notification) => (
                  <div key={notification.id} className="p-3 rounded-lg border" data-testid={`notification-${notification.id}`}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-sm flex items-center gap-2">
                        {notification.priority === "high" && <AlertCircle className="h-3 w-3 text-red-500" />}
                        {notification.title}
                      </span>
                      <span className="text-xs text-muted-foreground">{notification.date}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{notification.message}</p>
                  </div>
                ))}
                {notifications.length === 0 && (
                  <p className="text-center text-muted-foreground py-4">No notifications</p>
                )}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5" />
            Recent Activity
          </CardTitle>
          <CardDescription>Latest migration events and updates</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {activityFeed.map((activity) => (
              <div key={activity.id} className="flex items-start gap-3 py-2" data-testid={`activity-${activity.id}`}>
                {getActivityIcon(activity.type)}
                <div className="flex-1">
                  <p className="text-sm">{activity.message}</p>
                  <p className="text-xs text-muted-foreground">{activity.timestamp}</p>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </div>
            ))}
            {activityFeed.length === 0 && (
              <p className="text-center text-muted-foreground py-4">No recent activity to display yet.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
