import { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { 
  GitBranch, 
  ArrowRight, 
  ArrowUp, 
  ArrowDown,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  Calendar,
  Users,
  Zap,
  RefreshCw,
  GripVertical,
  Layers,
  Target,
  Clock,
  Sparkles
} from "lucide-react";
import type { ConversionJob } from "@shared/schema";

interface TieredApp {
  id: string;
  name: string;
  tier: "migrate" | "consolidate" | "retire";
  wave: number;
  priority: number;
  complexity: "low" | "medium" | "high";
  estimatedHours: number;
  assignedTeam: string | null;
  status: "pending" | "in_progress" | "completed";
  dependencies: string[];
}

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

function seededRandom(seed: number, index: number): number {
  const x = Math.sin(seed + index) * 10000;
  return Math.floor((x - Math.floor(x)) * 100);
}

function generateTieredApps(jobs: ConversionJob[]): TieredApp[] {
  const tiers: Array<"migrate" | "consolidate" | "retire"> = ["migrate", "consolidate", "retire"];
  const complexities: Array<"low" | "medium" | "high"> = ["low", "medium", "high"];
  const teams = ["Alpha Team", "Beta Team", "Gamma Team", null];
  const statuses: Array<"pending" | "in_progress" | "completed"> = ["pending", "in_progress", "completed"];
  
  return jobs.map((job, index) => {
    const seed = hashCode(job.id);
    return {
      id: job.id,
      name: job.name,
      tier: tiers[seededRandom(seed, 1) % 3],
      wave: (seededRandom(seed, 2) % 5) + 1,
      priority: index + 1,
      complexity: complexities[seededRandom(seed, 3) % 3],
      estimatedHours: (seededRandom(seed, 4) % 100) + 20,
      assignedTeam: teams[seededRandom(seed, 5) % teams.length],
      status: statuses[seededRandom(seed, 6) % 3],
      dependencies: [],
    };
  });
}

const tierConfig = {
  migrate: { 
    label: "Migrate", 
    color: "border-green-500 bg-green-500/5", 
    headerColor: "bg-green-500",
    icon: CheckCircle2,
    description: "Priority apps for Power BI migration"
  },
  consolidate: { 
    label: "Consolidate", 
    color: "border-amber-500 bg-amber-500/5", 
    headerColor: "bg-amber-500",
    icon: AlertTriangle,
    description: "Apps to merge before migration"
  },
  retire: { 
    label: "Retire", 
    color: "border-red-500 bg-red-500/5", 
    headerColor: "bg-red-500",
    icon: XCircle,
    description: "Apps to decommission"
  },
};

const complexityColors = {
  low: "bg-green-500/20 text-green-700 dark:text-green-400",
  medium: "bg-amber-500/20 text-amber-700 dark:text-amber-400",
  high: "bg-red-500/20 text-red-700 dark:text-red-400",
};

export default function TierManagement() {
  const [searchQuery, setSearchQuery] = useState("");
  const [apps, setApps] = useState<TieredApp[]>([]);
  const [draggedApp, setDraggedApp] = useState<TieredApp | null>(null);

  const { isDemoMode } = useDemoMode();
  
  const { data: rawJobs = [], isLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  const jobs = rawJobs || [];

  // Initialize apps from jobs using useEffect
  useEffect(() => {
    if (jobs.length > 0 && apps.length === 0) {
      setApps(generateTieredApps(jobs));
    }
  }, [jobs]);

  const filteredApps = apps.filter(app => 
    app.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const appsByTier = {
    migrate: filteredApps.filter(a => a.tier === "migrate").sort((a, b) => a.priority - b.priority),
    consolidate: filteredApps.filter(a => a.tier === "consolidate").sort((a, b) => a.priority - b.priority),
    retire: filteredApps.filter(a => a.tier === "retire").sort((a, b) => a.priority - b.priority),
  };

  const handleDragStart = (app: TieredApp) => {
    setDraggedApp(app);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (tier: "migrate" | "consolidate" | "retire") => {
    if (draggedApp && draggedApp.tier !== tier) {
      setApps(prev => prev.map(a => 
        a.id === draggedApp.id ? { ...a, tier } : a
      ));
    }
    setDraggedApp(null);
  };

  const moveApp = (appId: string, direction: "up" | "down") => {
    setApps(prev => {
      const app = prev.find(a => a.id === appId);
      if (!app) return prev;
      
      const tierApps = prev.filter(a => a.tier === app.tier).sort((a, b) => a.priority - b.priority);
      const currentIndex = tierApps.findIndex(a => a.id === appId);
      const newIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
      
      if (newIndex < 0 || newIndex >= tierApps.length) return prev;
      
      const swapApp = tierApps[newIndex];
      return prev.map(a => {
        if (a.id === appId) return { ...a, priority: swapApp.priority };
        if (a.id === swapApp.id) return { ...a, priority: app.priority };
        return a;
      });
    });
  };

  const summary = {
    totalApps: apps.length,
    totalHours: apps.filter(a => a.tier === "migrate").reduce((acc, a) => acc + a.estimatedHours, 0),
    waves: Math.max(...apps.map(a => a.wave), 0),
    completed: apps.filter(a => a.status === "completed").length,
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <GitBranch className="h-6 w-6 text-primary" />
            Tier Management
          </h1>
          <p className="text-muted-foreground mt-1">
            Organize apps into migration tiers with drag-and-drop prioritization
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search apps..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 w-[200px]"
              data-testid="input-search-tiers"
            />
          </div>
          <Button data-testid="button-save-tiers">
            <Sparkles className="mr-2 h-4 w-4" />
            Auto-Organize
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Layers className="h-4 w-4" />
              Total Apps
            </CardDescription>
            <CardTitle className="text-3xl">{summary.totalApps}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Across all tiers</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Clock className="h-4 w-4" />
              Migration Hours
            </CardDescription>
            <CardTitle className="text-3xl">{summary.totalHours.toLocaleString()}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">For migrate tier</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Calendar className="h-4 w-4" />
              Migration Waves
            </CardDescription>
            <CardTitle className="text-3xl">{summary.waves}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Planned phases</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Target className="h-4 w-4" />
              Completed
            </CardDescription>
            <CardTitle className="text-3xl">{summary.completed}</CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={(summary.completed / summary.totalApps) * 100} className="h-2" />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {(Object.keys(tierConfig) as Array<keyof typeof tierConfig>).map((tier) => {
          const config = tierConfig[tier];
          const Icon = config.icon;
          const tierApps = appsByTier[tier];
          const tierHours = tierApps.reduce((acc, a) => acc + a.estimatedHours, 0);

          return (
            <Card 
              key={tier} 
              className={`${config.color} transition-colors ${draggedApp ? "border-dashed" : ""}`}
              onDragOver={handleDragOver}
              onDrop={() => handleDrop(tier)}
              data-testid={`tier-${tier}`}
            >
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`w-8 h-8 rounded-full ${config.headerColor} flex items-center justify-center`}>
                      <Icon className="h-4 w-4 text-white" />
                    </div>
                    <div>
                      <CardTitle className="text-lg">{config.label}</CardTitle>
                      <CardDescription className="text-xs">{config.description}</CardDescription>
                    </div>
                  </div>
                  <Badge variant="secondary">{tierApps.length}</Badge>
                </div>
                <div className="flex items-center gap-4 text-sm text-muted-foreground pt-2">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {tierHours.toLocaleString()}h
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 max-h-[500px] overflow-y-auto">
                {tierApps.length === 0 ? (
                  <div className="py-8 text-center text-muted-foreground border-2 border-dashed rounded-lg">
                    <p className="text-sm">Drag apps here</p>
                  </div>
                ) : (
                  tierApps.map((app, index) => (
                    <div
                      key={app.id}
                      draggable
                      onDragStart={() => handleDragStart(app)}
                      className="p-3 rounded-lg border bg-background hover-elevate cursor-grab active:cursor-grabbing"
                      data-testid={`tier-app-${app.id}`}
                    >
                      <div className="flex items-start gap-2">
                        <GripVertical className="h-4 w-4 mt-1 text-muted-foreground flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-medium truncate text-sm">{app.name}</p>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => moveApp(app.id, "up")}
                                disabled={index === 0}
                                data-testid={`move-up-${app.id}`}
                              >
                                <ArrowUp className="h-3 w-3" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => moveApp(app.id, "down")}
                                disabled={index === tierApps.length - 1}
                                data-testid={`move-down-${app.id}`}
                              >
                                <ArrowDown className="h-3 w-3" />
                              </Button>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <Badge variant="outline" className="text-xs">
                              Wave {app.wave}
                            </Badge>
                            <Badge className={`text-xs ${complexityColors[app.complexity]}`}>
                              {app.complexity}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {app.estimatedHours}h
                            </span>
                          </div>
                          {app.assignedTeam && (
                            <div className="flex items-center gap-1 mt-2 text-xs text-muted-foreground">
                              <Users className="h-3 w-3" />
                              {app.assignedTeam}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Migration Wave Planning
          </CardTitle>
          <CardDescription>Timeline view of migration waves</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {[1, 2, 3, 4, 5].map((wave) => {
              const waveApps = apps.filter(a => a.wave === wave && a.tier === "migrate");
              const waveHours = waveApps.reduce((acc, a) => acc + a.estimatedHours, 0);
              const completedApps = waveApps.filter(a => a.status === "completed").length;
              
              return (
                <div key={wave} className="flex items-center gap-4">
                  <div className="w-20 flex-shrink-0">
                    <Badge variant="outline" className="font-mono">
                      Wave {wave}
                    </Badge>
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm">{waveApps.length} apps</span>
                      <span className="text-sm text-muted-foreground">{waveHours}h</span>
                    </div>
                    <div className="h-8 bg-muted rounded-lg overflow-hidden flex">
                      {waveApps.map((app) => (
                        <div
                          key={app.id}
                          className={`h-full flex items-center justify-center text-xs px-1 border-r border-background ${
                            app.status === "completed" 
                              ? "bg-green-500 text-white" 
                              : app.status === "in_progress"
                              ? "bg-amber-500 text-white"
                              : "bg-muted-foreground/20"
                          }`}
                          style={{ width: `${(app.estimatedHours / waveHours) * 100}%`, minWidth: "20px" }}
                          title={app.name}
                        >
                          {waveApps.length <= 5 && app.name.slice(0, 3)}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="w-20 text-right">
                    <span className="text-sm text-muted-foreground">
                      {completedApps}/{waveApps.length}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
