/**
 * @deprecated RETIRED PAGE — not routed. `/dashboard` redirects to
 * `/command-center` (see `client/src/App.tsx`). Kept on disk for reversibility
 * only. It hosts the retired `GuidedConversionFlow` (a legacy 4-step onboarding
 * flow). The single, canonical migration journey is the 7-stage Migration
 * Command Center (`client/src/pages/MigrationCommandCenter.tsx`); its stages are
 * defined once in `@/lib/migrationStages`. If this page is ever revived, any
 * progress UI must derive from that canonical source — do not reintroduce a
 * divergent stage/step model.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RecentActivity } from "@/components/RecentActivity";
import { RecentlyViewed } from "@/components/RecentlyViewed";
import { GuidedConversionFlow } from "@/components/GuidedConversionFlow";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { DashboardSkeleton } from "@/components/LoadingSkeletons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  FileText,
  CheckCircle2,
  XCircle,
  Clock,
  Upload,
  ArrowRight,
  Zap,
  TrendingUp,
  Timer,
  AlertTriangle,
  Flag,
  Target,
  LayoutDashboard,
  ChevronDown,
  ChevronUp,
  BarChart3,
} from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Link } from "wouter";
import type { DashboardStats, ConversionJob } from "@shared/schema";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useUserRole } from "@/contexts/UserRoleContext";

function formatAvgTime(seconds: number | undefined): string {
  if (seconds === undefined || seconds === null || seconds < 0 || !isFinite(seconds)) {
    return "—";
  }
  if (seconds >= 3600) {
    return `${Math.round(seconds / 3600)}h`;
  }
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)}m`;
  }
  return `${Math.round(seconds)}s`;
}

export default function Dashboard() {
  const { isDemoMode } = useDemoMode();
  const { canEdit, canViewExecutive } = useUserRole();
  const [showBatchProgress, setShowBatchProgress] = useState(true);
  
  const { data: rawStats, isLoading: statsLoading } = useQuery<DashboardStats>({
    queryKey: ["/api/stats"],
  });

  const { data: rawJobs, isLoading: jobsLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  const stats = rawStats;
  const jobs = rawJobs || [];
  
  const activeJobs = jobs?.filter(j => ["pending", "parsing", "converting", "generating"].includes(j.status)) || [];
  const totalJobsCount = stats?.totalJobs ?? 0;
  const migrationProgress = totalJobsCount > 0 ? Math.min(100, Math.round(((stats?.completedJobs ?? 0) / totalJobsCount) * 100)) : 0;

  if (statsLoading || jobsLoading) {
    return <DashboardSkeleton />;
  }

  if (!jobs || jobs.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          icon={LayoutDashboard}
          title="Migration Overview"
          description="Monitor your Qlik to Power BI conversions"
          helpText="Top-level view of your migration: in-flight jobs, conversion statistics, and recent activity across the platform."
          actions={canEdit ? (
            <Link href="/upload">
              <Button data-testid="button-new-conversion">
                <Upload className="mr-2 h-4 w-4" />
                New Conversion
              </Button>
            </Link>
          ) : undefined}
        />
        <GuidedConversionFlow />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        icon={LayoutDashboard}
        title="Migration Overview"
        description="Monitor your Qlik to Power BI conversions"
        helpText="Top-level view of your migration: in-flight jobs, conversion statistics, and recent activity across the platform."
        actions={
          <Link href="/upload">
            <Button data-testid="button-new-conversion">
              <Upload className="mr-2 h-4 w-4" />
              New Conversion
            </Button>
          </Link>
        }
      />

      {/* Primary Metrics - Consolidated single row */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 lg:grid-cols-6" data-testid="key-metrics">
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-primary/10 shrink-0">
            <FileText className="h-5 w-5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold truncate">{stats?.totalJobs || 0}</p>
            <p className="text-xs text-muted-foreground truncate">Total</p>
          </div>
        </div>
        
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-green-500/10 shrink-0">
            <CheckCircle2 className="h-5 w-5 text-green-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold text-green-600 truncate">{stats?.completedJobs || 0}</p>
            <p className="text-xs text-muted-foreground truncate">Completed</p>
          </div>
        </div>
        
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-amber-500/10 shrink-0">
            <Clock className="h-5 w-5 text-amber-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold text-amber-600 truncate">{stats?.pendingJobs || 0}</p>
            <p className="text-xs text-muted-foreground truncate">In Progress</p>
          </div>
        </div>
        
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-red-500/10 shrink-0">
            <XCircle className="h-5 w-5 text-red-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold text-red-600 truncate">{stats?.failedJobs || 0}</p>
            <p className="text-xs text-muted-foreground truncate">Failed</p>
          </div>
        </div>
        
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-accent/10 shrink-0">
            <TrendingUp className="h-5 w-5 text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold text-accent truncate">{stats?.successRate || 0}%</p>
            <p className="text-xs text-muted-foreground truncate">Success Rate</p>
          </div>
        </div>
        
        <div className="bg-card border rounded-lg p-4 flex items-center gap-3 overflow-hidden">
          <div className="p-2 rounded-lg bg-blue-500/10 shrink-0">
            <Timer className="h-5 w-5 text-blue-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold text-blue-600 truncate">{formatAvgTime(stats?.avgConversionTime)}</p>
            <p className="text-xs text-muted-foreground truncate">Avg Time</p>
          </div>
        </div>
      </div>

      {/* Migration Journey - Compact inline version */}
      <Card className="border-dashed" data-testid="migration-journey-section">
        <CardHeader className="py-3 px-4">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Zap className="h-4 w-4 text-primary" />
              Migration Journey
            </CardTitle>
            <Link href="/guided-migration">
              <Button variant="ghost" size="sm" className="text-xs h-7">
                View Details
                <ArrowRight className="h-3 w-3 ml-1" />
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent className="pt-0 pb-4 px-4">
          <GuidedConversionFlow compact />
        </CardContent>
      </Card>

      {/* Executive summary is available only when the signed-in role grants it. */}
      {canViewExecutive && (
        <Card className="border-primary/30 bg-gradient-to-r from-primary/5 to-blue-600/5" data-testid="executive-summary">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-primary" />
                <CardTitle className="text-base">Executive Summary</CardTitle>
              </div>
              <Link href="/executive">
                <Button variant="outline" size="sm" data-testid="button-view-executive">
                  Full Report
                  <ArrowRight className="h-4 w-4 ml-2" />
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
              <div className="text-center p-3 bg-background rounded-lg border">
                <CheckCircle2 className="h-5 w-5 text-green-600 mx-auto mb-1" />
                <p className="text-xl font-bold text-green-600">{stats?.completedJobs ?? 0}</p>
                <p className="text-xs text-muted-foreground">Completed</p>
              </div>
              <div className="text-center p-3 bg-background rounded-lg border">
                <Target className="h-5 w-5 text-purple-600 mx-auto mb-1" />
                <p className="text-xl font-bold text-purple-600">{migrationProgress}%</p>
                <p className="text-xs text-muted-foreground">Migration Progress</p>
              </div>
              <div className="text-center p-3 bg-background rounded-lg border">
                <TrendingUp className="h-5 w-5 text-emerald-600 mx-auto mb-1" />
                <p className="text-xl font-bold text-emerald-600">{stats?.successRate ?? 0}%</p>
                <p className="text-xs text-muted-foreground">Success Rate</p>
              </div>
              <div className="text-center p-3 bg-background rounded-lg border">
                <Timer className="h-5 w-5 text-blue-600 mx-auto mb-1" />
                <p className="text-xl font-bold text-blue-600">{formatAvgTime(stats?.avgConversionTime)}</p>
                <p className="text-xs text-muted-foreground">Avg Time</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Batch Progress - Collapsible */}
      {activeJobs.length > 0 && (
        <Collapsible open={showBatchProgress} onOpenChange={setShowBatchProgress}>
          <Card data-testid="batch-progress">
            <CardHeader className="pb-3">
              <CollapsibleTrigger asChild>
                <div className="flex items-center justify-between cursor-pointer">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Zap className="h-4 w-4 text-primary" />
                    Active Jobs
                    <span className="text-sm font-normal text-muted-foreground">
                      ({activeJobs.length} in progress)
                    </span>
                  </CardTitle>
                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0">
                    {showBatchProgress ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </CollapsibleTrigger>
            </CardHeader>
            <CollapsibleContent>
              <CardContent className="pt-0">
                <div className="space-y-3">
                  {activeJobs.slice(0, 5).map((job) => (
                    <div key={job.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="truncate font-medium max-w-[200px]">{job.name}</span>
                        <span className="text-muted-foreground capitalize text-xs">{job.status}</span>
                      </div>
                      <Progress value={job.progress} className="h-1.5" />
                    </div>
                  ))}
                  {activeJobs.length > 5 && (
                    <Link href="/queue">
                      <Button variant="ghost" size="sm" className="w-full text-xs">
                        View all {activeJobs.length} jobs
                        <ArrowRight className="h-3 w-3 ml-1" />
                      </Button>
                    </Link>
                  )}
                </div>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}

      {/* Recently Viewed - Compact */}
      <RecentlyViewed />

      {/* Main Content Grid - Activity + Quick Actions */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RecentActivity jobs={jobs || []} isLoading={jobsLoading} />
        </div>

        <div className="space-y-4">
          <Card data-testid="quick-actions">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Quick Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Link href="/upload" className="block">
                <Button variant="outline" className="w-full justify-start gap-3 h-auto py-3" data-testid="button-upload-files">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 shrink-0">
                    <Upload className="h-4 w-4 text-primary" />
                  </div>
                  <div className="text-left min-w-0">
                    <p className="font-medium text-sm">Upload Files</p>
                    <p className="text-xs text-muted-foreground truncate">
                      QVD, QVW, or QVF
                    </p>
                  </div>
                  <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground shrink-0" />
                </Button>
              </Link>
              <Link href="/queue" className="block">
                <Button variant="outline" className="w-full justify-start gap-3 h-auto py-3" data-testid="button-view-queue">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-500/10 shrink-0">
                    <Clock className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="text-left min-w-0">
                    <p className="font-medium text-sm">View Queue</p>
                    <p className="text-xs text-muted-foreground truncate">
                      Monitor conversions
                    </p>
                  </div>
                  <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground shrink-0" />
                </Button>
              </Link>
              <Link href="/reports" className="block">
                <Button variant="outline" className="w-full justify-start gap-3 h-auto py-3" data-testid="button-view-reports">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-500/10 shrink-0">
                    <BarChart3 className="h-4 w-4 text-blue-600" />
                  </div>
                  <div className="text-left min-w-0">
                    <p className="font-medium text-sm">Reports</p>
                    <p className="text-xs text-muted-foreground truncate">
                      Analysis & insights
                    </p>
                  </div>
                  <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground shrink-0" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* Jobs by Priority - Compact card */}
          <Card className="border-dashed" data-testid="priority-summary">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Flag className="h-4 w-4 text-muted-foreground" />
                Jobs by Priority
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-4 gap-2 text-center">
                <div>
                  <p className="text-lg font-bold text-red-600">{stats?.jobsByPriority?.critical || 0}</p>
                  <p className="text-[10px] text-muted-foreground">Critical</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-orange-600">{stats?.jobsByPriority?.high || 0}</p>
                  <p className="text-[10px] text-muted-foreground">High</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-blue-600">{stats?.jobsByPriority?.normal || 0}</p>
                  <p className="text-[10px] text-muted-foreground">Normal</p>
                </div>
                <div>
                  <p className="text-lg font-bold text-muted-foreground">{stats?.jobsByPriority?.low || 0}</p>
                  <p className="text-[10px] text-muted-foreground">Low</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
