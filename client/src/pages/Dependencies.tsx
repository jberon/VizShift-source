import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Network,
  Search,
  Database,
  FileText,
  ArrowRight,
  AlertTriangle,
  CheckCircle,
  Eye,
} from "lucide-react";
import type { ConversionJob, DataSource } from "@shared/schema";
import { DataLineageGraph } from "@/components/DataLineageGraph";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface DependencyWithNames {
  id: string;
  jobId: string;
  dataSourceId: string;
  usageType: string | null;
  tableName: string | null;
  dashboardName: string;
  dataSourceName: string;
}

interface ImpactAnalysis {
  source?: DataSource;
  dashboard?: ConversionJob;
  affectedDashboards?: ConversionJob[];
  dataSources?: DataSource[];
  relatedDashboards?: ConversionJob[];
  totalAffected?: number;
  totalRelated?: number;
}

export default function Dependencies() {
  const { isDemoMode } = useDemoMode();
  const [search, setSearch] = useState("");
  const [selectedSource, setSelectedSource] = useState<string>("");
  const [selectedDashboard, setSelectedDashboard] = useState<string>("");

  const { data: rawDependencies, isLoading: depsLoading } = useQuery<DependencyWithNames[]>({
    queryKey: ["/api/dependencies"],
  });

  const { data: rawSources } = useQuery<DataSource[]>({
    queryKey: ["/api/data-sources"],
  });

  const { data: rawJobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: sourceImpact } = useQuery<ImpactAnalysis>({
    queryKey: ["/api/impact-analysis/source", selectedSource],
    enabled: !!selectedSource && isDemoMode,
  });

  const { data: dashboardImpact } = useQuery<ImpactAnalysis>({
    queryKey: ["/api/impact-analysis/dashboard", selectedDashboard],
    enabled: !!selectedDashboard && isDemoMode,
  });
  
  const dependencies = rawDependencies || [];
  const sources = rawSources || [];
  const jobs = rawJobs || [];

  const filteredDeps = dependencies?.filter((dep) => {
    return dep.dashboardName.toLowerCase().includes(search.toLowerCase()) ||
      dep.dataSourceName.toLowerCase().includes(search.toLowerCase()) ||
      dep.tableName?.toLowerCase().includes(search.toLowerCase());
  }) || [];

  const dashboardGroups = filteredDeps.reduce((acc, dep) => {
    if (!acc[dep.dashboardName]) {
      acc[dep.dashboardName] = [];
    }
    acc[dep.dashboardName].push(dep);
    return acc;
  }, {} as Record<string, DependencyWithNames[]>);

  const sourceGroups = filteredDeps.reduce((acc, dep) => {
    if (!acc[dep.dataSourceName]) {
      acc[dep.dataSourceName] = [];
    }
    acc[dep.dataSourceName].push(dep);
    return acc;
  }, {} as Record<string, DependencyWithNames[]>);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dependency Mapping</h1>
        <p className="text-muted-foreground">
          Visualize relationships between dashboards and data sources
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Dependencies</CardTitle>
            <Network className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-deps">{dependencies?.length || 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Data Sources</CardTitle>
            <Database className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-source-count">{Object.keys(sourceGroups).length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Dashboards</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-dashboard-count">{Object.keys(dashboardGroups).length}</div>
          </CardContent>
        </Card>
      </div>

      <DataLineageGraph
        dataSources={sources || []}
        dashboards={jobs || []}
        dependencies={dependencies || []}
      />

      <Tabs defaultValue="by-dashboard" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <TabsList>
            <TabsTrigger value="by-dashboard" data-testid="tab-by-dashboard">By Dashboard</TabsTrigger>
            <TabsTrigger value="by-source" data-testid="tab-by-source">By Data Source</TabsTrigger>
            <TabsTrigger value="impact" data-testid="tab-impact">Impact Analysis</TabsTrigger>
          </TabsList>
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-testid="input-search-deps"
              placeholder="Search dependencies..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        <TabsContent value="by-dashboard" className="space-y-4">
          {depsLoading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-32 w-full" />
              ))}
            </div>
          ) : Object.keys(dashboardGroups).length === 0 ? (
            <Card>
              <CardContent className="text-center py-12">
                <Network className="mx-auto h-12 w-12 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-semibold">No dependencies found</h3>
                <p className="text-muted-foreground">
                  Link data sources to dashboards to see the dependency map.
                </p>
              </CardContent>
            </Card>
          ) : (
            Object.entries(dashboardGroups).map(([dashboardName, deps]) => (
              <Card key={dashboardName} data-testid={`card-dashboard-${dashboardName.replace(/\s/g, "-")}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg">{dashboardName}</CardTitle>
                    </div>
                    <Badge>{deps.length} sources</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {deps.map((dep) => (
                      <div
                        key={dep.id}
                        className="flex items-center gap-3 p-3 rounded-lg bg-muted/50"
                      >
                        <Database className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{dep.dataSourceName}</span>
                        {dep.tableName && (
                          <>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                            <Badge variant="outline">{dep.tableName}</Badge>
                          </>
                        )}
                        {dep.usageType && (
                          <Badge variant="secondary" className="ml-auto">{dep.usageType}</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="by-source" className="space-y-4">
          {Object.keys(sourceGroups).length === 0 ? (
            <Card>
              <CardContent className="text-center py-12">
                <Database className="mx-auto h-12 w-12 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-semibold">No data sources linked</h3>
                <p className="text-muted-foreground">
                  Link data sources to see which dashboards depend on them.
                </p>
              </CardContent>
            </Card>
          ) : (
            Object.entries(sourceGroups).map(([sourceName, deps]) => (
              <Card key={sourceName} data-testid={`card-source-${sourceName.replace(/\s/g, "-")}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Database className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg">{sourceName}</CardTitle>
                    </div>
                    <Badge>{deps.length} dashboards</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {deps.map((dep) => (
                      <div
                        key={dep.id}
                        className="flex items-center gap-3 p-3 rounded-lg bg-muted/50"
                      >
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{dep.dashboardName}</span>
                        {dep.tableName && (
                          <>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                            <Badge variant="outline">{dep.tableName}</Badge>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="impact" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Database className="h-5 w-5" />
                  Analyze Data Source Impact
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Select value={selectedSource} onValueChange={setSelectedSource}>
                  <SelectTrigger data-testid="select-impact-source">
                    <SelectValue placeholder="Select a data source" />
                  </SelectTrigger>
                  <SelectContent>
                    {sources?.map((source) => (
                      <SelectItem key={source.id} value={source.id}>{source.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {sourceImpact && (
                  <div className="space-y-3 pt-4">
                    <div className="flex items-center gap-2 text-lg font-medium">
                      <AlertTriangle className="h-5 w-5 text-orange-500" />
                      {sourceImpact.totalAffected} dashboards affected
                    </div>
                    <div className="space-y-2">
                      {sourceImpact.affectedDashboards?.map((dashboard) => (
                        <div
                          key={dashboard.id}
                          className="flex items-center gap-2 p-2 rounded bg-muted/50"
                        >
                          <FileText className="h-4 w-4 text-muted-foreground" />
                          <span>{dashboard.name}</span>
                          <Badge variant="outline" className="ml-auto">{dashboard.status}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Analyze Dashboard Dependencies
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Select value={selectedDashboard} onValueChange={setSelectedDashboard}>
                  <SelectTrigger data-testid="select-impact-dashboard">
                    <SelectValue placeholder="Select a dashboard" />
                  </SelectTrigger>
                  <SelectContent>
                    {jobs?.map((job) => (
                      <SelectItem key={job.id} value={job.id}>{job.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {dashboardImpact && (
                  <div className="space-y-4 pt-4">
                    <div>
                      <h4 className="font-medium mb-2 flex items-center gap-2">
                        <Database className="h-4 w-4" />
                        Uses {dashboardImpact.dataSources?.length || 0} data sources
                      </h4>
                      <div className="space-y-2">
                        {dashboardImpact.dataSources?.map((source) => (
                          <div
                            key={source.id}
                            className="flex items-center gap-2 p-2 rounded bg-muted/50"
                          >
                            <CheckCircle className="h-4 w-4 text-green-500" />
                            <span>{source.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    {dashboardImpact.relatedDashboards && dashboardImpact.relatedDashboards.length > 0 && (
                      <div>
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Network className="h-4 w-4" />
                          {dashboardImpact.totalRelated} related dashboards
                        </h4>
                        <p className="text-sm text-muted-foreground mb-2">
                          These dashboards share the same data sources
                        </p>
                        <div className="space-y-2">
                          {dashboardImpact.relatedDashboards.map((dashboard) => (
                            <div
                              key={dashboard.id}
                              className="flex items-center gap-2 p-2 rounded bg-muted/50"
                            >
                              <FileText className="h-4 w-4 text-muted-foreground" />
                              <span>{dashboard.name}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
