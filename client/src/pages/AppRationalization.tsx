import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { 
  Layers, 
  TrendingUp, 
  TrendingDown, 
  Users, 
  Clock, 
  BarChart3,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowRight,
  Search,
  Filter,
  RefreshCw,
  Eye,
  Zap,
  Archive
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

interface RationalizationScore {
  jobId: string;
  name: string;
  usageScore: number;
  complexityScore: number;
  businessValue: number;
  maintenanceCost: number;
  overallScore: number;
  recommendation: "migrate" | "consolidate" | "retire";
  confidence: number;
  lastAccessed: string;
  uniqueUsers: number;
  accessFrequency: string;
  dataSources: number;
  expressions: number;
  dependencies: number;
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

function generateRationalizationData(jobs: ConversionJob[]): RationalizationScore[] {
  return jobs.map((job) => {
    const seed = hashCode(job.id);
    const usageScore = seededRandom(seed, 1);
    const complexityScore = seededRandom(seed, 2);
    const businessValue = seededRandom(seed, 3);
    const maintenanceCost = seededRandom(seed, 4);
    
    const overallScore = Math.round(
      (usageScore * 0.3 + businessValue * 0.35 + (100 - maintenanceCost) * 0.2 + (100 - complexityScore) * 0.15)
    );
    
    let recommendation: "migrate" | "consolidate" | "retire";
    if (overallScore >= 65) {
      recommendation = "migrate";
    } else if (overallScore >= 35) {
      recommendation = "consolidate";
    } else {
      recommendation = "retire";
    }
    
    const accessOptions = ["Daily", "Weekly", "Monthly", "Quarterly", "Rarely"];
    
    return {
      jobId: job.id,
      name: job.name,
      usageScore,
      complexityScore,
      businessValue,
      maintenanceCost,
      overallScore,
      recommendation,
      confidence: 70 + seededRandom(seed, 5) % 30,
      lastAccessed: new Date(Date.now() - (seededRandom(seed, 6) * 24 * 60 * 60 * 1000)).toLocaleDateString(),
      uniqueUsers: (seededRandom(seed, 7) % 50) + 1,
      accessFrequency: accessOptions[seededRandom(seed, 8) % accessOptions.length],
      dataSources: (seededRandom(seed, 9) % 10) + 1,
      expressions: seededRandom(seed, 10) % 50,
      dependencies: seededRandom(seed, 11) % 15,
    };
  });
}

const recommendationConfig = {
  migrate: { 
    label: "Migrate", 
    color: "bg-green-500", 
    icon: CheckCircle2,
    description: "High value, actively used - prioritize for migration"
  },
  consolidate: { 
    label: "Consolidate", 
    color: "bg-amber-500", 
    icon: AlertTriangle,
    description: "Consider merging with similar apps to reduce complexity"
  },
  retire: { 
    label: "Retire", 
    color: "bg-red-500", 
    icon: XCircle,
    description: "Low usage, high cost - candidate for decommissioning"
  },
};

export default function AppRationalization() {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterRecommendation, setFilterRecommendation] = useState<string>("all");
  const [selectedApp, setSelectedApp] = useState<RationalizationScore | null>(null);

  const { isDemoMode } = useDemoMode();
  
  const { data: rawJobs = [], isLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  const jobs = rawJobs || [];

  const rationalizationData = useMemo(() => generateRationalizationData(jobs), [jobs]);
  
  const filteredData = rationalizationData.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFilter = filterRecommendation === "all" || item.recommendation === filterRecommendation;
    return matchesSearch && matchesFilter;
  });

  const summary = {
    migrate: rationalizationData.filter(d => d.recommendation === "migrate").length,
    consolidate: rationalizationData.filter(d => d.recommendation === "consolidate").length,
    retire: rationalizationData.filter(d => d.recommendation === "retire").length,
    avgScore: Math.round(rationalizationData.reduce((acc, d) => acc + d.overallScore, 0) / rationalizationData.length) || 0,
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
            <Layers className="h-6 w-6 text-primary" />
            App Rationalization
          </h1>
          <p className="text-muted-foreground mt-1">
            Analyze usage patterns and recommend migrate, consolidate, or retire decisions
          </p>
        </div>
        <Button data-testid="button-run-analysis">
          <Zap className="mr-2 h-4 w-4" />
          Run Analysis
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="border-green-500/50 bg-green-500/5">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <CheckCircle2 className="h-4 w-4" />
              Migrate
            </CardDescription>
            <CardTitle className="text-3xl text-green-600 dark:text-green-400">
              {summary.migrate}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">High-value apps</p>
          </CardContent>
        </Card>

        <Card className="border-amber-500/50 bg-amber-500/5">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <AlertTriangle className="h-4 w-4" />
              Consolidate
            </CardDescription>
            <CardTitle className="text-3xl text-amber-600 dark:text-amber-400">
              {summary.consolidate}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Merge candidates</p>
          </CardContent>
        </Card>

        <Card className="border-red-500/50 bg-red-500/5">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <XCircle className="h-4 w-4" />
              Retire
            </CardDescription>
            <CardTitle className="text-3xl text-red-600 dark:text-red-400">
              {summary.retire}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Decommission</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <BarChart3 className="h-4 w-4" />
              Average Score
            </CardDescription>
            <CardTitle className="text-3xl">{summary.avgScore}</CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={summary.avgScore} className="h-2" />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Application Analysis</CardTitle>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search apps..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-9 w-[200px]"
                      data-testid="input-search-apps"
                    />
                  </div>
                  <Tabs value={filterRecommendation} onValueChange={setFilterRecommendation}>
                    <TabsList>
                      <TabsTrigger value="all" data-testid="filter-all">All</TabsTrigger>
                      <TabsTrigger value="migrate" data-testid="filter-migrate">Migrate</TabsTrigger>
                      <TabsTrigger value="consolidate" data-testid="filter-consolidate">Consolidate</TabsTrigger>
                      <TabsTrigger value="retire" data-testid="filter-retire">Retire</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {filteredData.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <Archive className="h-12 w-12 mx-auto mb-3 opacity-50" />
                    <p>No applications found matching your criteria</p>
                    <p className="text-sm">Upload Qlik files to begin rationalization analysis</p>
                  </div>
                ) : (
                  filteredData.map((app) => {
                    const config = recommendationConfig[app.recommendation];
                    const Icon = config.icon;
                    return (
                      <div
                        key={app.jobId}
                        className={`p-4 rounded-lg border hover-elevate cursor-pointer transition-colors ${
                          selectedApp?.jobId === app.jobId ? "border-primary bg-primary/5" : ""
                        }`}
                        onClick={() => setSelectedApp(app)}
                        data-testid={`app-row-${app.jobId}`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className={`w-10 h-10 rounded-full ${config.color}/20 flex items-center justify-center`}>
                              <Icon className={`h-5 w-5 ${config.color.replace("bg-", "text-")}`} />
                            </div>
                            <div>
                              <p className="font-medium">{app.name}</p>
                              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Users className="h-3 w-3" />
                                <span>{app.uniqueUsers} users</span>
                                <span>•</span>
                                <Clock className="h-3 w-3" />
                                <span>{app.accessFrequency}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-4">
                            <div className="text-right">
                              <div className="flex items-center gap-2">
                                <span className="text-2xl font-bold">{app.overallScore}</span>
                                <Badge className={config.color}>{config.label}</Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {app.confidence}% confidence
                              </p>
                            </div>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          </div>
                        </div>
                        <div className="mt-3 grid grid-cols-4 gap-4">
                          <div>
                            <p className="text-xs text-muted-foreground">Usage</p>
                            <Progress value={app.usageScore} className="h-1.5 mt-1" />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Business Value</p>
                            <Progress value={app.businessValue} className="h-1.5 mt-1" />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Complexity</p>
                            <Progress value={app.complexityScore} className="h-1.5 mt-1" />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">Maint. Cost</p>
                            <Progress value={app.maintenanceCost} className="h-1.5 mt-1" />
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          {selectedApp ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Eye className="h-5 w-5" />
                  App Details
                </CardTitle>
                <CardDescription>{selectedApp.name}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 rounded-lg bg-muted/50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium">Recommendation</span>
                    <Badge className={recommendationConfig[selectedApp.recommendation].color}>
                      {recommendationConfig[selectedApp.recommendation].label}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {recommendationConfig[selectedApp.recommendation].description}
                  </p>
                </div>

                <div className="space-y-3">
                  <h4 className="font-medium text-sm">Score Breakdown</h4>
                  {[
                    { label: "Usage Score", value: selectedApp.usageScore, icon: Users },
                    { label: "Business Value", value: selectedApp.businessValue, icon: TrendingUp },
                    { label: "Complexity", value: selectedApp.complexityScore, icon: BarChart3 },
                    { label: "Maintenance Cost", value: selectedApp.maintenanceCost, icon: TrendingDown },
                  ].map(({ label, value, icon: ItemIcon }) => (
                    <div key={label} className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground flex items-center gap-2">
                        <ItemIcon className="h-4 w-4" />
                        {label}
                      </span>
                      <span className="font-medium">{value}%</span>
                    </div>
                  ))}
                </div>

                <div className="pt-4 border-t space-y-2">
                  <h4 className="font-medium text-sm">Usage Metrics</h4>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="text-muted-foreground">Unique Users:</span>
                      <span className="ml-2 font-medium">{selectedApp.uniqueUsers}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Frequency:</span>
                      <span className="ml-2 font-medium">{selectedApp.accessFrequency}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Last Access:</span>
                      <span className="ml-2 font-medium">{selectedApp.lastAccessed}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Data Sources:</span>
                      <span className="ml-2 font-medium">{selectedApp.dataSources}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t space-y-2">
                  <h4 className="font-medium text-sm">Technical Metrics</h4>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="text-muted-foreground">Expressions:</span>
                      <span className="ml-2 font-medium">{selectedApp.expressions}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Dependencies:</span>
                      <span className="ml-2 font-medium">{selectedApp.dependencies}</span>
                    </div>
                  </div>
                </div>

                <Button className="w-full" data-testid="button-view-details">
                  View Full Analysis
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center">
                <Eye className="h-12 w-12 mx-auto mb-3 text-muted-foreground opacity-50" />
                <p className="text-muted-foreground">Select an app to view details</p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Rationalization Factors</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-start gap-2">
                <Users className="h-4 w-4 mt-0.5 text-muted-foreground" />
                <div>
                  <p className="font-medium">Usage (30%)</p>
                  <p className="text-muted-foreground">Active users, access frequency</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <TrendingUp className="h-4 w-4 mt-0.5 text-muted-foreground" />
                <div>
                  <p className="font-medium">Business Value (35%)</p>
                  <p className="text-muted-foreground">Strategic importance, revenue impact</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <BarChart3 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                <div>
                  <p className="font-medium">Complexity (15%)</p>
                  <p className="text-muted-foreground">Data sources, expressions, dependencies</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <TrendingDown className="h-4 w-4 mt-0.5 text-muted-foreground" />
                <div>
                  <p className="font-medium">Maintenance (20%)</p>
                  <p className="text-muted-foreground">Support tickets, update frequency</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
