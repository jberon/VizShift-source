import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Target,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Users,
  ArrowRight,
  Zap,
  TrendingUp,
  FileText,
  Database,
  Shield,
  BarChart3,
  Play,
  Pause,
  AlertCircle,
  ChevronRight,
  Calendar,
  Filter,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  ExternalLink
} from "lucide-react";

interface Project {
  id: string;
  name: string;
  status: "active" | "paused" | "completed" | "blocked";
  progress: number;
  currentStage: string;
  owner: string;
  ownerInitials: string;
  apps: number;
  expressions: number;
  lastActivity: string;
  blockers: number;
  dueDate: string;
}

interface Blocker {
  id: string;
  projectId: string;
  projectName: string;
  type: "conversion" | "validation" | "security" | "performance";
  severity: "critical" | "high" | "medium";
  title: string;
  owner: string;
  ownerInitials: string;
  createdAt: string;
  status: "open" | "in_progress";
}

interface NextAction {
  id: string;
  title: string;
  description: string;
  project: string;
  priority: "high" | "medium" | "low";
  estimatedTime: string;
  tool: string;
  toolPath: string;
}

const mockProjects: Project[] = [
  {
    id: "1",
    name: "Healthcare Analytics Migration",
    status: "active",
    progress: 67,
    currentStage: "Conversion",
    owner: "Sarah Chen",
    ownerInitials: "SC",
    apps: 45,
    expressions: 1234,
    lastActivity: "2 hours ago",
    blockers: 3,
    dueDate: "Mar 15, 2026"
  },
  {
    id: "2",
    name: "Finance Reporting Suite",
    status: "blocked",
    progress: 42,
    currentStage: "Validation",
    owner: "Mike Johnson",
    ownerInitials: "MJ",
    apps: 28,
    expressions: 892,
    lastActivity: "1 day ago",
    blockers: 5,
    dueDate: "Apr 1, 2026"
  },
  {
    id: "3",
    name: "Supply Chain Dashboards",
    status: "active",
    progress: 89,
    currentStage: "Deployment",
    owner: "Emily Rodriguez",
    ownerInitials: "ER",
    apps: 12,
    expressions: 456,
    lastActivity: "30 mins ago",
    blockers: 0,
    dueDate: "Feb 28, 2026"
  },
  {
    id: "4",
    name: "HR Analytics Platform",
    status: "paused",
    progress: 23,
    currentStage: "Assessment",
    owner: "David Kim",
    ownerInitials: "DK",
    apps: 8,
    expressions: 234,
    lastActivity: "1 week ago",
    blockers: 1,
    dueDate: "May 15, 2026"
  }
];

const mockBlockers: Blocker[] = [
  {
    id: "b1",
    projectId: "2",
    projectName: "Finance Reporting Suite",
    type: "conversion",
    severity: "critical",
    title: "Complex Set Analysis with nested AGGR failing conversion",
    owner: "Mike Johnson",
    ownerInitials: "MJ",
    createdAt: "2 days ago",
    status: "open"
  },
  {
    id: "b2",
    projectId: "1",
    projectName: "Healthcare Analytics Migration",
    type: "security",
    severity: "critical",
    title: "Section Access rules not fully mapped to RLS",
    owner: "Sarah Chen",
    ownerInitials: "SC",
    createdAt: "1 day ago",
    status: "in_progress"
  },
  {
    id: "b3",
    projectId: "2",
    projectName: "Finance Reporting Suite",
    type: "validation",
    severity: "high",
    title: "Data variance of 2.3% in monthly aggregates",
    owner: "Mike Johnson",
    ownerInitials: "MJ",
    createdAt: "3 days ago",
    status: "open"
  },
  {
    id: "b4",
    projectId: "1",
    projectName: "Healthcare Analytics Migration",
    type: "performance",
    severity: "medium",
    title: "DAX query taking 15s vs 2s in Qlik",
    owner: "Sarah Chen",
    ownerInitials: "SC",
    createdAt: "5 days ago",
    status: "in_progress"
  }
];

const mockNextActions: NextAction[] = [
  {
    id: "a1",
    title: "Resolve Section Access mapping",
    description: "Complete RLS rule configuration for patient data tables",
    project: "Healthcare Analytics Migration",
    priority: "high",
    estimatedTime: "2 hours",
    tool: "Security Converter",
    toolPath: "/security-converter"
  },
  {
    id: "a2",
    title: "Fix nested AGGR conversion",
    description: "Manual review required for 12 complex expressions",
    project: "Finance Reporting Suite",
    priority: "high",
    estimatedTime: "4 hours",
    tool: "AI Migration Advisor",
    toolPath: "/ai-advisor"
  },
  {
    id: "a3",
    title: "Run data validation",
    description: "Execute row-level comparison for Sales table",
    project: "Supply Chain Dashboards",
    priority: "medium",
    estimatedTime: "1 hour",
    tool: "Data Validation",
    toolPath: "/validation"
  },
  {
    id: "a4",
    title: "Optimize slow DAX queries",
    description: "Apply performance recommendations from analyzer",
    project: "Healthcare Analytics Migration",
    priority: "medium",
    estimatedTime: "3 hours",
    tool: "DAX Optimizer",
    toolPath: "/dax-optimizer"
  }
];

export default function ProjectCockpit() {
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("projects");
  const { isDemoMode } = useDemoMode();

  const { data: jobs = [], isLoading: jobsLoading } = useQuery<Array<{ id: number; name: string; status: string; errorMessage?: string | null; priority?: string | null; submittedBy?: string | null; updatedAt?: string | null }>>({ queryKey: ["/api/jobs"] });
  const { data: migrationProjects = [], isLoading: projectsLoading } = useQuery<Array<{ id: number; name: string; status?: string | null; progress?: number | null; owner?: string | null; targetEndDate?: string | null }>>({ queryKey: ["/api/migration-phases"] });
  const { data: stats, isLoading: statsLoading } = useQuery({ queryKey: ["/api/migration-metrics/latest"] });

  const isLoading = jobsLoading || projectsLoading || statsLoading;

  const mappedProjects: Project[] = migrationProjects.map((mp) => ({
    id: String(mp.id),
    name: mp.name || "Unnamed Project",
    status: (mp.status === "in_progress" ? "active" : mp.status === "completed" ? "completed" : "active") as "active" | "completed" | "paused",
    progress: Math.round((mp.progress || 0) * 100),
    currentStage: mp.status ? mp.status.charAt(0).toUpperCase() + mp.status.slice(1) : "Planning",
    owner: mp.owner || "Team",
    ownerInitials: (mp.owner || "TM").split(" ").map((n: string) => n[0]).join("").substring(0, 2),
    apps: 0,
    expressions: 0,
    lastActivity: "Recently",
    blockers: 0,
    dueDate: mp.targetEndDate ? new Date(mp.targetEndDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "TBD",
  })) as Project[];

  const projects: Project[] = isDemoMode ? mockProjects : mappedProjects;

  const mappedBlockers: Blocker[] = jobs
    .filter((job) => job.status === "failed" || job.errorMessage)
    .map((job) => ({
      id: `blocker-${job.id}`,
      projectId: String(job.id),
      projectName: job.name || "Unknown Project",
      type: "conversion" as const,
      severity: job.priority === "critical" ? "critical" : job.priority === "high" ? "high" : "medium" as const,
      title: job.errorMessage || `Job ${job.name} failed`,
      owner: job.submittedBy || "Team",
      ownerInitials: (job.submittedBy || "TM").split(" ").map((n: string) => n[0]).join("").substring(0, 2),
      createdAt: job.updatedAt ? new Date(job.updatedAt).toLocaleDateString() : "Recently",
      status: "open" as const,
    }));

  const blockers: Blocker[] = isDemoMode ? mockBlockers : mappedBlockers;

  const getStatusIcon = (status: Project["status"]) => {
    switch (status) {
      case "active": return <Play className="h-3 w-3" />;
      case "paused": return <Pause className="h-3 w-3" />;
      case "completed": return <CheckCircle2 className="h-3 w-3" />;
      case "blocked": return <AlertCircle className="h-3 w-3" />;
    }
  };

  const getStatusColor = (status: Project["status"]) => {
    switch (status) {
      case "active": return "bg-green-500/10 text-green-600 dark:text-green-400";
      case "paused": return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400";
      case "completed": return "bg-blue-500/10 text-blue-600 dark:text-blue-400";
      case "blocked": return "bg-red-500/10 text-red-600 dark:text-red-400";
    }
  };

  const getSeverityColor = (severity: Blocker["severity"]) => {
    switch (severity) {
      case "critical": return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800";
      case "high": return "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800";
      case "medium": return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-200 dark:border-yellow-800";
    }
  };

  const getPriorityColor = (priority: NextAction["priority"]) => {
    switch (priority) {
      case "high": return "bg-red-500/10 text-red-600 dark:text-red-400";
      case "medium": return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400";
      case "low": return "bg-green-500/10 text-green-600 dark:text-green-400";
    }
  };

  const totalApps = projects.reduce((sum, p) => sum + p.apps, 0);
  const totalExpressions = projects.reduce((sum, p) => sum + p.expressions, 0);
  const activeProjects = projects.filter(p => p.status === "active").length;
  const avgProgress = projects.length > 0 ? projects.reduce((sum, p) => sum + p.progress, 0) / projects.length : 0;

  return (
    <div className="min-h-screen bg-background">
      <div className="border-b">
        <div className="container mx-auto px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="page-title">
                <Target className="h-6 w-6 text-primary" />
                Project Cockpit
              </h1>
              <p className="text-muted-foreground text-sm mt-1">
                Your migration command center - track progress, resolve blockers, take action
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" data-testid="button-refresh">
                <RefreshCw className="h-4 w-4 mr-2" />
                Refresh
              </Button>
              <Button variant="outline" size="sm" data-testid="button-settings">
                <Settings className="h-4 w-4" />
              </Button>
              <Button size="sm" data-testid="button-new-project">
                <Plus className="h-4 w-4 mr-2" />
                New Project
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-6 py-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <Card data-testid="stat-active-projects">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Active Projects</p>
                  <p className="text-2xl font-bold">{activeProjects}</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <Target className="h-5 w-5 text-primary" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-total-apps">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total Apps</p>
                  <p className="text-2xl font-bold">{totalApps}</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-blue-500/10 flex items-center justify-center">
                  <Database className="h-5 w-5 text-blue-500" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-expressions">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Expressions</p>
                  <p className="text-2xl font-bold">{totalExpressions.toLocaleString()}</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-purple-500/10 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-purple-500" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-avg-progress">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Avg Progress</p>
                  <p className="text-2xl font-bold">{avgProgress.toFixed(0)}%</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-green-500/10 flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-green-500" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-lg">Migration Projects</CardTitle>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm">
                      <Filter className="h-4 w-4 mr-2" />
                      Filter
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-3">
                    {projects.map((project) => (
                      <div
                        key={project.id}
                        className={`p-4 rounded-lg border transition-colors cursor-pointer hover-elevate ${
                          selectedProject === project.id ? "border-primary bg-primary/5" : ""
                        }`}
                        onClick={() => setSelectedProject(project.id)}
                        data-testid={`project-card-${project.id}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                          <div className="flex items-center gap-3">
                            <Avatar className="h-8 w-8">
                              <AvatarFallback className="text-xs">{project.ownerInitials}</AvatarFallback>
                            </Avatar>
                            <div>
                              <h3 className="font-medium">{project.name}</h3>
                              <p className="text-xs text-muted-foreground">
                                {project.apps} apps • {project.expressions} expressions
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge className={`${getStatusColor(project.status)} flex items-center gap-1`}>
                              {getStatusIcon(project.status)}
                              {project.status}
                            </Badge>
                            {project.blockers > 0 && (
                              <Badge variant="outline" className="text-red-600 dark:text-red-400 border-red-200 dark:border-red-800">
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                {project.blockers}
                              </Badge>
                            )}
                          </div>
                        </div>
                        
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="text-muted-foreground">
                              Stage: <span className="text-foreground font-medium">{project.currentStage}</span>
                            </span>
                            <span className="font-medium">{project.progress}%</span>
                          </div>
                          <Progress value={project.progress} className="h-2" />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {project.lastActivity}
                            </span>
                            <span className="flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              Due: {project.dueDate}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-red-500" />
                    <CardTitle className="text-lg">Active Blockers</CardTitle>
                    <Badge variant="outline" className="text-red-600">{blockers.length}</Badge>
                  </div>
                  <Button variant="ghost" size="sm">
                    View All
                    <ChevronRight className="h-4 w-4 ml-1" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {blockers.slice(0, 4).map((blocker) => (
                    <div
                      key={blocker.id}
                      className={`p-3 rounded-lg border ${getSeverityColor(blocker.severity)}`}
                      data-testid={`blocker-${blocker.id}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-xs">
                            {blocker.type}
                          </Badge>
                          <Badge className={getSeverityColor(blocker.severity)}>
                            {blocker.severity}
                          </Badge>
                        </div>
                        <span className="text-xs text-muted-foreground">{blocker.createdAt}</span>
                      </div>
                      <p className="font-medium text-sm mb-2">{blocker.title}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Avatar className="h-5 w-5">
                            <AvatarFallback className="text-[10px]">{blocker.ownerInitials}</AvatarFallback>
                          </Avatar>
                          <span>{blocker.projectName}</span>
                        </div>
                        <Button variant="ghost" size="sm" className="h-7 text-xs">
                          Resolve
                          <ArrowRight className="h-3 w-3 ml-1" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-primary" />
                  <CardTitle className="text-lg">Recommended Actions</CardTitle>
                </div>
                <CardDescription>AI-powered next steps based on your progress</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {!isDemoMode && (
                    <p className="text-sm text-muted-foreground py-4 text-center" data-testid="empty-next-actions">
                      Recommended actions will appear here as your migration progresses.
                    </p>
                  )}
                  {isDemoMode && mockNextActions.map((action, index) => (
                    <div
                      key={action.id}
                      className="p-3 rounded-lg border hover-elevate cursor-pointer"
                      data-testid={`action-${action.id}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                        <Badge className={getPriorityColor(action.priority)}>
                          {action.priority}
                        </Badge>
                        <span className="text-xs text-muted-foreground flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {action.estimatedTime}
                        </span>
                      </div>
                      <h4 className="font-medium text-sm mb-1">{action.title}</h4>
                      <p className="text-xs text-muted-foreground mb-2">{action.description}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">{action.project}</span>
                        <Link href={action.toolPath}>
                          <Button variant="ghost" size="sm" className="h-7 text-xs">
                            {action.tool}
                            <ExternalLink className="h-3 w-3 ml-1" />
                          </Button>
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-yellow-500" />
                  <CardTitle className="text-lg">Quick Actions</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-2">
                  <Link href="/expressions">
                    <Button variant="outline" className="w-full justify-start h-auto py-3" data-testid="quick-action-expressions">
                      <FileText className="h-4 w-4 mr-2" />
                      <div className="text-left">
                        <div className="text-sm font-medium">Expressions</div>
                        <div className="text-xs text-muted-foreground">Convert DAX</div>
                      </div>
                    </Button>
                  </Link>
                  <Link href="/validation">
                    <Button variant="outline" className="w-full justify-start h-auto py-3" data-testid="quick-action-validation">
                      <CheckCircle2 className="h-4 w-4 mr-2" />
                      <div className="text-left">
                        <div className="text-sm font-medium">Validate</div>
                        <div className="text-xs text-muted-foreground">Compare data</div>
                      </div>
                    </Button>
                  </Link>
                  <Link href="/security-converter">
                    <Button variant="outline" className="w-full justify-start h-auto py-3" data-testid="quick-action-security">
                      <Shield className="h-4 w-4 mr-2" />
                      <div className="text-left">
                        <div className="text-sm font-medium">Security</div>
                        <div className="text-xs text-muted-foreground">RLS mapping</div>
                      </div>
                    </Button>
                  </Link>
                  <Link href="/ai-advisor">
                    <Button variant="outline" className="w-full justify-start h-auto py-3" data-testid="quick-action-ai">
                      <Sparkles className="h-4 w-4 mr-2" />
                      <div className="text-left">
                        <div className="text-sm font-medium">AI Advisor</div>
                        <div className="text-xs text-muted-foreground">Get help</div>
                      </div>
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-blue-500" />
                  <CardTitle className="text-lg">Team Activity</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback className="text-xs">SC</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="text-sm">
                        <span className="font-medium">Sarah Chen</span> completed 24 expression conversions
                      </p>
                      <p className="text-xs text-muted-foreground">2 hours ago</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback className="text-xs">MJ</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="text-sm">
                        <span className="font-medium">Mike Johnson</span> flagged 3 blockers for review
                      </p>
                      <p className="text-xs text-muted-foreground">5 hours ago</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback className="text-xs">ER</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="text-sm">
                        <span className="font-medium">Emily Rodriguez</span> passed data validation
                      </p>
                      <p className="text-xs text-muted-foreground">1 day ago</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
