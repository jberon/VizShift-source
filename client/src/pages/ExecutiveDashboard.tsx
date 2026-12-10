import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshCw, TrendingUp, AlertTriangle, CheckCircle, Clock, XCircle, BarChart3, Building2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ExportButtons } from "@/components/ExportButtons";
import { useUserRole } from "@/contexts/UserRoleContext";
import type { MigrationMetrics, ConversionJob, RiskScore } from "@shared/schema";

export default function ExecutiveDashboard() {
  const { canEdit, canExport } = useUserRole();
  const { data: metrics, isLoading: metricsLoading } = useQuery<MigrationMetrics>({
    queryKey: ["/api/migration-metrics/latest"],
  });

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: riskScores = [] } = useQuery<RiskScore[]>({
    queryKey: ["/api/risk-scores"],
  });

  const calculateMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/migration-metrics/calculate"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/migration-metrics/latest"] });
    },
  });

  const totalDashboards = metrics?.totalDashboards || jobs.length;
  const completedDashboards = metrics?.completedDashboards || jobs.filter(j => j.status === "completed").length;
  const inProgressDashboards = metrics?.inProgressDashboards || jobs.filter(j => ["parsing", "converting", "generating"].includes(j.status)).length;
  const pendingDashboards = metrics?.pendingDashboards || jobs.filter(j => j.status === "pending").length;
  const failedDashboards = metrics?.failedDashboards || jobs.filter(j => j.status === "failed").length;
  
  const completionRate = totalDashboards > 0 ? Math.round((completedDashboards / totalDashboards) * 100) : 0;

  const byDepartment = (metrics?.byDepartment as Record<string, { total: number; completed: number; pending: number; failed: number }>) || {};
  const byPriority = (metrics?.byPriority as Record<string, { total: number; completed: number }>) || {};

  const criticalRisks = riskScores.filter(r => r.riskLevel === "critical" || r.riskLevel === "high");

  if (metricsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold" data-testid="text-page-title">Executive Briefing</h1>
          <p className="text-sm md:text-base text-muted-foreground">Real-time migration progress and risk overview</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row w-full md:w-auto">
          {canExport && (
            <ExportButtons
              title="Executive Migration Report"
              subtitle="VizShift Migration Overview"
              headers={["Metric", "Value"]}
              rows={[
                ["Total Dashboards", totalDashboards],
                ["Completed", completedDashboards],
                ["In Progress", inProgressDashboards],
                ["Pending", pendingDashboards],
                ["Failed", failedDashboards],
                ["Completion Rate", `${completionRate}%`],
              ]}
              summaryData={[
                { label: "Total Dashboards", value: totalDashboards },
                { label: "Completion Rate", value: `${completionRate}%` },
                { label: "Critical Risks", value: criticalRisks.length },
              ]}
            />
          )}
          {canEdit && (
            <Button
              onClick={() => calculateMutation.mutate()}
              disabled={calculateMutation.isPending}
              data-testid="button-refresh-metrics"
              className="w-full md:w-auto"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${calculateMutation.isPending ? "animate-spin" : ""}`} />
              Refresh Metrics
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Total Dashboards</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-dashboards">{totalDashboards}</div>
            <p className="text-xs text-muted-foreground">In migration scope</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Completed</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-completed-dashboards">{completedDashboards}</div>
            <Progress value={completionRate} className="mt-2" />
            <p className="text-xs text-muted-foreground mt-1">{completionRate}% complete</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">In Progress</CardTitle>
            <Clock className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600" data-testid="text-in-progress">{inProgressDashboards}</div>
            <p className="text-xs text-muted-foreground">Currently converting</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">At Risk</CardTitle>
            <AlertTriangle className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600" data-testid="text-at-risk">{criticalRisks.length}</div>
            <p className="text-xs text-muted-foreground">High/Critical risk items</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              Progress by Department
            </CardTitle>
            <CardDescription>Completion rates across departments</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {Object.entries(byDepartment).length > 0 ? (
                Object.entries(byDepartment).map(([dept, stats]) => {
                  const rate = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;
                  return (
                    <div key={dept} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">{dept}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-muted-foreground">
                            {stats.completed}/{stats.total}
                          </span>
                          <Badge variant={rate === 100 ? "default" : rate > 50 ? "secondary" : "outline"}>
                            {rate}%
                          </Badge>
                        </div>
                      </div>
                      <Progress value={rate} className="h-2" />
                    </div>
                  );
                })
              ) : (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No department data available. Click "Refresh Metrics" to calculate.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5" />
              Priority Distribution
            </CardTitle>
            <CardDescription>Dashboard counts by priority level</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {["critical", "high", "normal", "low"].map((priority) => {
                const stats = byPriority[priority] || { total: 0, completed: 0 };
                const priorityJobs = jobs.filter(j => j.priority === priority);
                const total = stats.total || priorityJobs.length;
                const completed = stats.completed || priorityJobs.filter(j => j.status === "completed").length;
                const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
                
                const colors: Record<string, string> = {
                  critical: "text-red-600",
                  high: "text-orange-600",
                  normal: "text-blue-600",
                  low: "text-gray-600",
                };

                return (
                  <div key={priority} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Badge variant={priority === "critical" ? "destructive" : priority === "high" ? "default" : "secondary"}>
                        {priority.charAt(0).toUpperCase() + priority.slice(1)}
                      </Badge>
                      <span className={`text-sm font-medium ${colors[priority]}`}>
                        {total} dashboards
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Progress value={rate} className="w-24 h-2" />
                      <span className="text-sm text-muted-foreground w-12 text-right">{rate}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-orange-500" />
            Risk Heatmap
          </CardTitle>
          <CardDescription>Dashboards with high risk scores requiring attention</CardDescription>
        </CardHeader>
        <CardContent>
          {criticalRisks.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {criticalRisks.slice(0, 9).map((risk) => {
                const job = jobs.find(j => j.id === risk.jobId);
                return (
                  <div
                    key={risk.id}
                    className={`p-3 rounded-lg border ${
                      risk.riskLevel === "critical" ? "border-red-500 bg-red-50 dark:bg-red-950" : "border-orange-500 bg-orange-50 dark:bg-orange-950"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-medium text-sm truncate">{job?.name || "Unknown"}</span>
                      <Badge variant={risk.riskLevel === "critical" ? "destructive" : "default"}>
                        {risk.overallScore}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                      <span>Complexity: {risk.complexityScore || 0}</span>
                      <span>Dependencies: {risk.dependencyScore || 0}</span>
                      <span>Security: {risk.securityScore || 0}</span>
                      <span>Data Volume: {risk.dataVolumeScore || 0}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <CheckCircle className="h-12 w-12 mx-auto mb-2 text-green-500" />
              <p>No high-risk dashboards identified</p>
              <p className="text-sm">All dashboards are within acceptable risk thresholds</p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">Pending</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-yellow-600">{pendingDashboards}</div>
            <p className="text-sm text-muted-foreground">Awaiting conversion</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">Failed</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-red-600">{failedDashboards}</div>
            <p className="text-sm text-muted-foreground">Require attention</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">Success Rate</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-green-600">
              {totalDashboards > 0 
                ? Math.round(((completedDashboards) / (completedDashboards + failedDashboards || 1)) * 100) 
                : 0}%
            </div>
            <p className="text-sm text-muted-foreground">Of completed conversions</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
