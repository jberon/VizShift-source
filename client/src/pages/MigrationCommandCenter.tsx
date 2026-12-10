import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  LayoutDashboard, 
  TrendingUp, 
  AlertTriangle, 
  CheckCircle2, 
  Clock, 
  Users,
  ArrowRight,
  Sparkles,
  Target,
  Shield,
  Zap,
  FileCheck,
  Rocket,
  Activity,
  RefreshCw,
  BarChart3,
  PieChart,
  ListChecks
} from "lucide-react";
import { Link } from "wouter";
import { queryClient } from "@/lib/queryClient";
import { LandingRequirementsCard } from "@/components/LandingRequirementsCard";
import { MovementHealthCard } from "@/components/MovementHealthCard";
import { FirstConversion } from "@/components/FirstConversion";
import { MOVEMENT_SUMMARY_API_PATH } from "@shared/movementSummary";
import {
  CANONICAL_MIGRATION_STAGES,
  CANONICAL_MIGRATION_PHASES,
  MIGRATION_STAGE_IDS,
  phaseForStage,
  type CanonicalMigrationStage,
  type MigrationStageId,
} from "@/lib/migrationStages";

type StageStatus = "completed" | "in_progress" | "pending" | "blocked" | "untracked";

interface MigrationStage extends CanonicalMigrationStage {
  icon: React.ReactNode;
  color: string;
  /** Primary deep-link for this stage — always a functional core route. */
  primaryRoute: string;
  primaryLabel: string;
  tools: { name: string; url: string }[];
}

// Presentation (icon/color/deep-links) layered onto the canonical stage
// definitions, keyed by canonical stage id. The stage identity, order, and
// count come from CANONICAL_MIGRATION_STAGES (the single source of truth) so
// this view can never drift from any other progress UI.
//
// Every `primaryRoute` and every tool `url` MUST resolve to a functional core
// route (see `client/src/lib/routeRegistry.ts` — CORE_NAV). No stage may
// deep-link into an experimental/roadmap shell; the 7-stage walkthrough test
// asserts this so the journey can never strand a user on a gated page.
const STAGE_PRESENTATION: Record<
  MigrationStageId,
  {
    icon: React.ReactNode;
    color: string;
    primaryRoute: string;
    primaryLabel: string;
    tools: { name: string; url: string }[];
  }
> = {
  discovery: {
    icon: <Target className="h-5 w-5" />,
    color: "text-emerald-500",
    primaryRoute: "/upload",
    primaryLabel: "Upload apps",
    tools: [
      { name: "Upload Files", url: "/upload" },
      { name: "Dependencies", url: "/dependencies" },
      { name: "Data Sources", url: "/data-sources" }
    ]
  },
  assessment: {
    icon: <Shield className="h-5 w-5" />,
    color: "text-blue-500",
    primaryRoute: "/readiness",
    primaryLabel: "Open readiness",
    tools: [
      { name: "Readiness", url: "/readiness" },
      { name: "Risk", url: "/risk" },
      { name: "ROI", url: "/roi" }
    ]
  },
  planning: {
    icon: <ListChecks className="h-5 w-5" />,
    color: "text-violet-500",
    primaryRoute: "/planning",
    primaryLabel: "Open planning",
    tools: [
      { name: "Planning", url: "/planning" },
      { name: "Dependencies", url: "/dependencies" }
    ]
  },
  conversion: {
    icon: <Zap className="h-5 w-5" />,
    color: "text-cyan-500",
    primaryRoute: "/converters",
    primaryLabel: "Open converters",
    tools: [
      { name: "Converters", url: "/converters" },
      { name: "Conversion Queue", url: "/queue" }
    ]
  },
  validation: {
    icon: <FileCheck className="h-5 w-5" />,
    color: "text-amber-500",
    primaryRoute: "/validation",
    primaryLabel: "Open validation",
    tools: [
      { name: "Validation", url: "/validation" },
      { name: "Insights", url: "/insights" }
    ]
  },
  deployment: {
    icon: <Rocket className="h-5 w-5" />,
    color: "text-orange-500",
    primaryRoute: "/pbi-deployment",
    primaryLabel: "Open deployment",
    tools: [
      { name: "Power BI Deployment", url: "/pbi-deployment" },
      { name: "Readiness", url: "/readiness" }
    ]
  },
  adoption: {
    icon: <Users className="h-5 w-5" />,
    color: "text-pink-500",
    primaryRoute: "/insights",
    primaryLabel: "Open insights",
    tools: [
      { name: "Insights", url: "/insights?view=adoption" },
      { name: "ROI", url: "/roi" }
    ]
  }
};

const MIGRATION_STAGES: MigrationStage[] = CANONICAL_MIGRATION_STAGES.map(
  (stage) => ({ ...stage, ...STAGE_PRESENTATION[stage.id] })
);

interface Recommendation {
  id: string;
  type: "next_step" | "tool_suggestion" | "risk_mitigation" | "optimization";
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  actionUrl: string;
  actionLabel: string;
  toolName: string;
}

interface ActivityItem {
  id: string;
  type: "conversion" | "validation" | "deployment" | "comment";
  title: string;
  description: string;
  actor: string;
  timestamp: string;
  entityName?: string;
}

// The activity feed returns real audit-log rows with ISO timestamps.
// Render them in human "X ago" terms instead of a raw machine string.
function formatRelativeTime(ts: string): string {
  const then = new Date(ts).getTime();
  if (Number.isNaN(then)) return ts;
  const sec = Math.round((Date.now() - then) / 1000);
  if (sec < 45) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? "" : "s"} ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day} day${day === 1 ? "" : "s"} ago`;
  const mo = Math.round(day / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? "" : "s"} ago`;
  return `${Math.round(mo / 12)} year${Math.round(mo / 12) === 1 ? "" : "s"} ago`;
}

const STAGE_STORAGE_KEY = "qs.migrationStage";

function loadInitialStage(): MigrationStageId {
  if (typeof window === "undefined") return CANONICAL_MIGRATION_STAGES[0].id;
  try {
    const saved = window.localStorage.getItem(STAGE_STORAGE_KEY);
    if (saved && (MIGRATION_STAGE_IDS as string[]).includes(saved)) {
      return saved as MigrationStageId;
    }
  } catch {
    /* localStorage unavailable — fall back to the first stage */
  }
  return CANONICAL_MIGRATION_STAGES[0].id;
}

export default function MigrationCommandCenter() {
  // The user's current stage is persisted so the journey is resumable across
  // sessions. There is always exactly one active stage (never null) so the
  // stepper and its detail panel are never blank.
  const [activeStage, setActiveStage] = useState<MigrationStageId>(loadInitialStage);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STAGE_STORAGE_KEY, activeStage);
    } catch {
      /* ignore persistence failures (private mode, etc.) */
    }
  }, [activeStage]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/migration-projects/stats"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/recommendations"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/activity-feed"] }),
        queryClient.invalidateQueries({ queryKey: [MOVEMENT_SUMMARY_API_PATH] }),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const { data: stats, isError: statsError } = useQuery<{
    totalApps: number;
    convertedApps: number;
    validatedApps: number;
    deployedApps: number;
    expressionsConverted: number;
    highConfidence: number;
    blockers: number;
    validationSuites?: {
      autoRulesTotal: number;
      manualRulesTotal: number;
      totalRules: number;
      jobsWithAutoSuite: number;
      jobsCompleted: number;
    };
  }>({
    queryKey: ["/api/migration-projects/stats"],
  });
  const statsLoading = stats === undefined && !statsError;

  const { data: recommendations, isLoading: recommendationsLoading, isError: recommendationsError } = useQuery<Recommendation[]>({
    queryKey: ["/api/recommendations"],
  });

  const { data: activities, isLoading: activitiesLoading } = useQuery<ActivityItem[]>({
    queryKey: ["/api/activity-feed"],
  });

  // Real journey progress derived from the live conversion funnel (stat cards
  // above). Phases this tool does not instrument (assessment, planning,
  // adoption) report null — the stepper shows NO metric for them (honest)
  // rather than a fabricated 0%. Overall is the mean of the phases we can
  // actually measure.
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
  const stageProgress: Record<string, number | null> = {
    discovery: (stats?.totalApps ?? 0) > 0 ? 100 : 0,
    assessment: null,
    planning: null,
    conversion: pct(stats?.convertedApps ?? 0, stats?.totalApps ?? 0),
    validation: pct(stats?.validatedApps ?? 0, stats?.totalApps ?? 0),
    deployment: pct(stats?.deployedApps ?? 0, stats?.totalApps ?? 0),
    adoption: null,
  };
  const measuredStages = Object.values(stageProgress).filter(
    (p): p is number => p !== null
  );
  const overallProgress = measuredStages.length
    ? Math.round(measuredStages.reduce((s, p) => s + p, 0) / measuredStages.length)
    : 0;
  const stageStatus = (p: number | null): StageStatus => {
    if (p === null) return "untracked";
    if (p >= 100) return "completed";
    if (p > 0) return "in_progress";
    return "pending";
  };

  // "Next best action": the single highest-priority recommendation, computed
  // from live /api/recommendations. Blockers/pending surface as context so the
  // user is told what to do next instead of having to decide.
  const priorityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const nextAction = [...(recommendations ?? [])].sort(
    (a, b) => (priorityRank[a.priority] ?? 3) - (priorityRank[b.priority] ?? 3)
  )[0];
  const appsRemaining = Math.max(0, (stats?.totalApps ?? 0) - (stats?.convertedApps ?? 0));

  const getStatusBadge = (status: StageStatus) => {
    switch (status) {
      case "completed":
        return <Badge variant="default" className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20">Completed</Badge>;
      case "in_progress":
        return <Badge variant="default" className="bg-blue-500/10 text-blue-500 border-blue-500/20">In Progress</Badge>;
      case "blocked":
        return <Badge variant="destructive">Blocked</Badge>;
      case "untracked":
        return <Badge variant="outline">Not tracked</Badge>;
      default:
        return <Badge variant="secondary">Pending</Badge>;
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "high": return "text-red-500 bg-red-500/10";
      case "medium": return "text-amber-500 bg-amber-500/10";
      default: return "text-slate-500 bg-slate-500/10";
    }
  };

  const getActivityIcon = (type: string) => {
    switch (type) {
      case "conversion": return <Zap className="h-4 w-4 text-cyan-500" />;
      case "validation": return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
      case "deployment": return <Rocket className="h-4 w-4 text-violet-500" />;
      default: return <Activity className="h-4 w-4 text-slate-500" />;
    }
  };

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6" data-testid="migration-command-center">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">Migration Command Center</h1>
          <p className="text-muted-foreground mt-1">
            Your unified dashboard for Qlik to Power BI migration
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={isRefreshing}
            data-testid="button-refresh"
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? "animate-spin" : ""}`} />
            {isRefreshing ? "Refreshing…" : "Refresh"}
          </Button>
          <Link href="/upload">
            <Button data-testid="button-start-wizard">
              <Sparkles className="h-4 w-4 mr-2" />
              Start Migration
            </Button>
          </Link>
        </div>
      </div>

       <FirstConversion />

      {recommendationsLoading ? (
        <Card data-testid="hero-next-action-loading">
          <CardContent className="flex items-center gap-4 p-6">
            <Skeleton className="hidden sm:block h-12 w-12 shrink-0 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-5 w-64 max-w-full" />
              <Skeleton className="h-4 w-80 max-w-full" />
            </div>
            <Skeleton className="h-10 w-32 shrink-0" />
          </CardContent>
        </Card>
      ) : nextAction ? (
        <Card
          className="border-primary/30 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent"
          data-testid="hero-next-action"
        >
          <CardContent className="flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <div className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                {nextAction.type === "risk_mitigation" ? <Shield className="h-6 w-6" />
                  : nextAction.type === "tool_suggestion" ? <Zap className="h-6 w-6" />
                  : nextAction.type === "optimization" ? <TrendingUp className="h-6 w-6" />
                  : <Target className="h-6 w-6" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                  <Sparkles className="h-3.5 w-3.5" />
                  Do this next
                </div>
                <h2 className="mt-1 text-xl font-bold tracking-tight" data-testid="text-next-action-title">
                  {nextAction.title}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{nextAction.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {(stats?.blockers ?? 0) > 0 && (
                    <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400" data-testid="text-next-action-blockers">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {stats?.blockers} blocker{stats?.blockers === 1 ? "" : "s"} need attention
                    </span>
                  )}
                  {appsRemaining > 0 && (
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {appsRemaining} app{appsRemaining === 1 ? "" : "s"} left to convert
                    </span>
                  )}
                </div>
              </div>
            </div>
            <Link href={nextAction.actionUrl} className="shrink-0">
              <Button size="lg" className="w-full md:w-auto" data-testid="button-next-action">
                {nextAction.actionLabel}
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      ) : recommendationsError ? (
        <Card className="border-destructive/30 bg-destructive/5" data-testid="hero-next-action-error">
          <CardContent className="flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <div className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Couldn't load recommendations
                </div>
                <h2 className="mt-1 text-xl font-bold tracking-tight">Recommendations unavailable</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  We couldn't reach the server for your next action. Retry, or continue to the migration queue.
                </p>
              </div>
            </div>
            <Button
              size="lg"
              variant="outline"
              className="w-full md:w-auto shrink-0"
              onClick={handleRefresh}
              data-testid="button-next-action"
            >
              <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? "animate-spin" : ""}`} />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card
          className="border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 to-transparent"
          data-testid="hero-next-action"
        >
          <CardContent className="flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <div className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                  <Sparkles className="h-3.5 w-3.5" />
                  You're all caught up
                </div>
                <h2 className="mt-1 text-xl font-bold tracking-tight">No blockers or pending actions</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Nothing needs your attention right now. Review the migration queue or start a new batch.
                </p>
              </div>
            </div>
            <Link href="/queue" className="shrink-0">
              <Button size="lg" variant="outline" className="w-full md:w-auto" data-testid="button-next-action">
                View Queue
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      )}

      {statsError ? (
        <Card className="border-destructive/30 bg-destructive/5" data-testid="card-stats-error">
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" />
              <div>
                <div className="font-semibold">Couldn't load migration metrics</div>
                <p className="text-sm text-muted-foreground">The server didn't respond. Your numbers aren't shown until we can load them.</p>
              </div>
            </div>
            <Button variant="outline" onClick={handleRefresh} className="shrink-0" data-testid="button-retry-stats">
              <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? "animate-spin" : ""}`} />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="hover-elevate cursor-pointer" data-testid="card-total-apps">
          <Link href="/queue" className="block">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Apps</CardTitle>
              <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {statsLoading ? (
                <><Skeleton className="h-8 w-16" /><Skeleton className="h-3 w-28 mt-2" /></>
              ) : (
                <>
                  <div className="text-2xl font-bold">{stats?.totalApps || 0}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {stats?.convertedApps || 0} converted ({Math.round(((stats?.convertedApps || 0) / (stats?.totalApps || 1)) * 100)}%)
                  </p>
                </>
              )}
            </CardContent>
          </Link>
        </Card>

        <Card className="hover-elevate cursor-pointer" data-testid="card-expressions">
          <Link href="/converters?tool=expressions" className="block">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Expressions</CardTitle>
              <Zap className="h-4 w-4 text-cyan-500" />
            </CardHeader>
            <CardContent>
              {statsLoading ? (
                <><Skeleton className="h-8 w-20" /><Skeleton className="h-3 w-32 mt-2" /></>
              ) : (
                <>
                  <div className="text-2xl font-bold">{stats?.expressionsConverted?.toLocaleString() || 0}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {stats?.highConfidence || 0}% high confidence
                  </p>
                </>
              )}
            </CardContent>
          </Link>
        </Card>

        <Card className="hover-elevate cursor-pointer" data-testid="card-validated">
          <Link href="/validation" className="block">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Validated</CardTitle>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </CardHeader>
            <CardContent>
              {statsLoading ? (
                <><Skeleton className="h-8 w-16" /><Skeleton className="h-3 w-36 mt-2" /></>
              ) : (
                <>
                  <div className="text-2xl font-bold">{stats?.validatedApps || 0}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {stats?.deployedApps || 0} deployed to production
                  </p>
                </>
              )}
            </CardContent>
          </Link>
        </Card>

        <Card className="hover-elevate cursor-pointer" data-testid="card-blockers">
          <Link href="/risk" className="block">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Blockers</CardTitle>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              {statsLoading ? (
                <><Skeleton className="h-8 w-12" /><Skeleton className="h-3 w-28 mt-2" /></>
              ) : (
                <>
                  <div className="text-2xl font-bold">{stats?.blockers || 0}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    items need attention
                  </p>
                </>
              )}
            </CardContent>
          </Link>
        </Card>
      </div>
      )}

      {/* Task #14: validation-suite coverage card. Surfaces the auto/manual
          split aggregated across every completed conversion so an analyst
          can see at a glance how much regression coverage exists. */}
      <Card data-testid="card-validation-suite">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Validation Suite Coverage
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Auto-generated rules per converted dashboard, plus manual overrides.
            </CardDescription>
          </div>
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
        </CardHeader>
        <CardContent>
          {((stats?.validationSuites?.totalRules ?? 0) > 0 || (stats?.validationSuites?.jobsCompleted ?? 0) > 0) ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div data-testid="stat-suite-jobs-with-auto">
              <div className="text-2xl font-bold">
                {stats?.validationSuites?.jobsWithAutoSuite ?? 0}
                <span className="text-sm font-normal text-muted-foreground">
                  {" "}/ {stats?.validationSuites?.jobsCompleted ?? 0}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">jobs with auto suite</p>
            </div>
            <div data-testid="stat-suite-auto-rules">
              <div className="text-2xl font-bold">
                {stats?.validationSuites?.autoRulesTotal?.toLocaleString() ?? 0}
              </div>
              <p className="text-xs text-muted-foreground mt-1">auto rules generated</p>
            </div>
            <div data-testid="stat-suite-manual-rules">
              <div className="text-2xl font-bold">
                {stats?.validationSuites?.manualRulesTotal?.toLocaleString() ?? 0}
              </div>
              <p className="text-xs text-muted-foreground mt-1">manual overrides</p>
            </div>
            <div data-testid="stat-suite-total-rules">
              <div className="text-2xl font-bold">
                {stats?.validationSuites?.totalRules?.toLocaleString() ?? 0}
              </div>
              <p className="text-xs text-muted-foreground mt-1">total rules</p>
            </div>
          </div>
          ) : (
            <div className="flex items-center gap-3 text-sm text-muted-foreground" data-testid="empty-validation-suite">
              <FileCheck className="h-4 w-4 text-muted-foreground shrink-0" />
              <span>No validation suites yet — auto-generated rules appear here once conversions complete.</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Task #439: cloud-landing requirements card. The exportable
          requirements package the data-migration workstream executes
          against — which tables must land, feeding which dashboards, in
          what order, plus explicit open questions. */}
      <LandingRequirementsCard />

      {/* Task #508: movement health at a glance — server-counted verdicts
          rendered verbatim; explicit "untracked" when nothing is recorded.
          Movement stays OUT of the overall-progress number by design: no
          real facts, no percentage. */}
      <MovementHealthCard />

      <Card data-testid="card-journey-map">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <TrendingUp className="h-5 w-5 text-primary" />
                Migration Journey
              </CardTitle>
              <CardDescription>Three phases — Understand, Convert, Prove it works</CardDescription>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold">{overallProgress}%</div>
              <p className="text-xs text-muted-foreground">Overall Progress</p>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-4">
            <Progress value={overallProgress} className="h-2" />
          </div>

          {/* Resumable stepper: the 7 canonical stages grouped under the 3
              user-facing phases (Understand → Convert → Prove it works) so the
              journey reads as three acts while every stage stays one click
              away. Exactly one stage is always active (persisted to
              localStorage), so the panel below is never blank. Untracked
              stages show no metric — an honest "navigable, not measured"
              state — instead of a fabricated 0%. */}
          <div className="grid grid-cols-1 lg:grid-cols-7 gap-3" data-testid="migration-stepper">
            {CANONICAL_MIGRATION_PHASES.map((phase) => {
              const phaseStages = phase.stageIds.map(
                (id) => MIGRATION_STAGES.find((s) => s.id === id)!
              );
              const phaseActive = phase.stageIds.includes(activeStage);
              const span =
                phaseStages.length === 1 ? "lg:col-span-1" : "lg:col-span-3";
              const innerCols =
                phaseStages.length === 1
                  ? "grid-cols-1"
                  : "grid-cols-1 sm:grid-cols-3";
              return (
                <section
                  key={phase.id}
                  className={`${span} rounded-lg border p-2 ${
                    phaseActive ? "border-primary/40 bg-primary/[0.03]" : "border-border/60 bg-muted/20"
                  }`}
                  data-testid={`phase-${phase.id}`}
                >
                  <div className="px-1 pb-2">
                    <div
                      className={`text-[11px] font-semibold uppercase tracking-wide ${
                        phaseActive ? "text-primary" : "text-muted-foreground"
                      }`}
                      data-testid={`phase-name-${phase.id}`}
                    >
                      {phase.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground/80 truncate">
                      {phase.description}
                    </div>
                  </div>
                  <ol className={`grid ${innerCols} gap-2`}>
                    {phaseStages.map((stage) => {
                      const index = MIGRATION_STAGE_IDS.indexOf(stage.id);
                      const progress = stageProgress[stage.id];
                      const isActive = activeStage === stage.id;
                      const tracked = progress !== null;
                      return (
                        <li key={stage.id}>
                          <button
                            type="button"
                            onClick={() => setActiveStage(stage.id)}
                            aria-current={isActive ? "step" : undefined}
                            className={`w-full text-left cursor-pointer p-3 rounded-lg border transition-all hover-elevate ${
                              isActive
                                ? "border-primary bg-primary/5 ring-1 ring-primary/40"
                                : "border-border bg-background hover:border-primary/50"
                            }`}
                            data-testid={`stage-${stage.id}`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${
                                  isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                                }`}
                                data-testid={`stage-number-${stage.id}`}
                              >
                                {index + 1}
                              </span>
                              <span className={stage.color}>{stage.icon}</span>
                            </div>
                            <div className="text-xs font-medium truncate mt-2">{stage.name}</div>
                            {tracked ? (
                              <>
                                <div className="text-xs text-muted-foreground mt-1" data-testid={`stage-metric-${stage.id}`}>
                                  {progress}%
                                </div>
                                <Progress value={progress ?? 0} className="h-1 mt-2" />
                              </>
                            ) : (
                              <div className="text-xs text-muted-foreground/70 mt-1" data-testid={`stage-open-${stage.id}`}>
                                Open
                              </div>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              );
            })}
          </div>

          <div className="mt-4 p-4 rounded-lg border bg-muted/30" data-testid="stage-details">
            {(() => {
              const stage = MIGRATION_STAGES.find((s) => s.id === activeStage);
              if (!stage) return null;
              const progress = stageProgress[stage.id];
              const tracked = progress !== null;
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={stage.color}>{stage.icon}</span>
                      <span className="font-medium" data-testid="text-active-stage">{stage.name}</span>
                      <Badge variant="outline" className="text-[10px] font-normal" data-testid="badge-active-phase">
                        {phaseForStage(stage.id).name}
                      </Badge>
                      {tracked && getStatusBadge(stageStatus(progress))}
                    </div>
                    {tracked && (
                      <span className="text-sm text-muted-foreground">
                        {progress}% complete
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">{stage.description}</p>
                  <div className="flex flex-wrap gap-2">
                    <Link href={stage.primaryRoute}>
                      <Button size="sm" data-testid="button-stage-primary">
                        {stage.primaryLabel}
                        <ArrowRight className="h-3 w-3 ml-1" />
                      </Button>
                    </Link>
                    {stage.tools
                      .filter((tool) => tool.url !== stage.primaryRoute)
                      .map((tool) => (
                        <Link key={tool.name} href={tool.url}>
                          <Button variant="outline" size="sm" data-testid={`tool-${tool.name.toLowerCase().replace(/\s+/g, '-')}`}>
                            {tool.name}
                            <ArrowRight className="h-3 w-3 ml-1" />
                          </Button>
                        </Link>
                      ))}
                  </div>
                </div>
              );
            })()}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2" data-testid="card-recommendations">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-violet-500" />
              AI Recommendations
            </CardTitle>
            <CardDescription>Smart suggestions based on your migration progress</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {recommendations?.filter((rec) => rec.id !== nextAction?.id).map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-start gap-3 p-3 rounded-lg border hover:bg-muted/50 transition-colors"
                  data-testid={`recommendation-${rec.id}`}
                >
                  <div className={`p-1.5 rounded ${getPriorityColor(rec.priority)}`}>
                    {rec.type === "next_step" && <ArrowRight className="h-4 w-4" />}
                    {rec.type === "tool_suggestion" && <Zap className="h-4 w-4" />}
                    {rec.type === "risk_mitigation" && <Shield className="h-4 w-4" />}
                    {rec.type === "optimization" && <TrendingUp className="h-4 w-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{rec.title}</span>
                      <Badge variant="outline" className="text-xs capitalize">{rec.priority}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mt-0.5">{rec.description}</p>
                  </div>
                  <Link href={rec.actionUrl}>
                    <Button size="sm" variant="outline" data-testid={`button-rec-${rec.id}`}>
                      {rec.actionLabel}
                    </Button>
                  </Link>
                </div>
              ))}
              {(recommendations?.filter((rec) => rec.id !== nextAction?.id).length ?? 0) === 0 && (
                <p className="text-sm text-muted-foreground" data-testid="text-no-recommendations">
                  No other suggestions right now.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-activity-feed">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-blue-500" />
              Recent Activity
            </CardTitle>
            <CardDescription>Latest actions from your team</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {activities?.map((activity) => (
                <div key={activity.id} className="flex gap-3" data-testid={`activity-${activity.id}`}>
                  <div className="mt-0.5">{getActivityIcon(activity.type)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium">{activity.title}</div>
                    <p className="text-xs text-muted-foreground">{activity.description}</p>
                    <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                      <span>{activity.actor}</span>
                      <span>&middot;</span>
                      <span>{formatRelativeTime(activity.timestamp)}</span>
                    </div>
                    {activity.entityName && (
                      <Badge variant="secondary" className="mt-1 text-xs">{activity.entityName}</Badge>
                    )}
                  </div>
                </div>
              ))}
              {(!activities || activities.length === 0) && (
                <div className="flex items-center gap-3 text-sm text-muted-foreground" data-testid="empty-activity-feed">
                  <Activity className="h-4 w-4 shrink-0" />
                  <span>
                    {activitiesLoading
                      ? "Loading recent activity…"
                      : "No recent activity yet — team actions appear here as migrations progress."}
                  </span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
