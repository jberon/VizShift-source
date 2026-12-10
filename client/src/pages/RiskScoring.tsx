import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, Shield, Calculator, RefreshCw, Trash2, TrendingUp } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/contexts/UserRoleContext";
import type { RiskScore, ConversionJob } from "@shared/schema";

export default function RiskScoringPage() {
  const { toast } = useToast();
  const { canEdit, canDelete } = useUserRole();

  const { data: riskScores = [], isLoading } = useQuery<RiskScore[]>({
    queryKey: ["/api/risk-scores"],
  });

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const calculateMutation = useMutation({
    mutationFn: (jobId: string) => apiRequest("POST", `/api/risk-scores/calculate/${jobId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/risk-scores"] });
      toast({ title: "Risk score calculated" });
    },
    onError: () => {
      toast({ title: "Failed to calculate risk score", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/risk-scores/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/risk-scores"] });
      toast({ title: "Risk score deleted" });
    },
  });

  const calculateAllMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/risk-scores/calculate-all");
      return response.json();
    },
    onSuccess: (data: { calculated: number }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/risk-scores"] });
      toast({ title: `Calculated ${data.calculated} risk scores` });
    },
    onError: () => {
      toast({ title: "Failed to calculate risk scores", variant: "destructive" });
    },
  });

  const getRiskBadge = (level: string) => {
    switch (level) {
      case "critical":
        return <Badge variant="destructive">Critical</Badge>;
      case "high":
        return <Badge className="bg-orange-500">High</Badge>;
      case "medium":
        return <Badge className="bg-yellow-500">Medium</Badge>;
      case "low":
        return <Badge className="bg-blue-500">Low</Badge>;
      default:
        return <Badge className="bg-green-500">Minimal</Badge>;
    }
  };

  const criticalCount = riskScores.filter(r => r.riskLevel === "critical").length;
  const highCount = riskScores.filter(r => r.riskLevel === "high").length;
  const mediumCount = riskScores.filter(r => r.riskLevel === "medium").length;
  const lowCount = riskScores.filter(r => r.riskLevel === "low" || r.riskLevel === "minimal").length;
  const avgScore = riskScores.length > 0 
    ? Math.round(riskScores.reduce((sum, r) => sum + r.overallScore, 0) / riskScores.length) 
    : 0;

  if (isLoading) {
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
          <h1 className="text-2xl md:text-3xl font-bold" data-testid="text-page-title">Risk Scoring Dashboard</h1>
          <p className="text-sm md:text-base text-muted-foreground">Auto-calculated risk scores for migration planning</p>
        </div>
        {canEdit && (
          <Button 
            onClick={() => calculateAllMutation.mutate()} 
            disabled={calculateAllMutation.isPending}
            data-testid="button-calculate-all"
            className="w-full md:w-auto"
          >
            <Calculator className={`mr-2 h-4 w-4 ${calculateAllMutation.isPending ? "animate-spin" : ""}`} />
            {calculateAllMutation.isPending ? "Calculating..." : "Calculate All Scores"}
          </Button>
        )}
      </div>

      <div className="grid gap-4 grid-cols-2 md:grid-cols-5">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Avg Risk Score</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-avg-score">{avgScore}</div>
            <Progress value={avgScore} className="mt-2" />
          </CardContent>
        </Card>

        <Card className="border-red-200 dark:border-red-900">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Critical</CardTitle>
            <AlertTriangle className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600" data-testid="text-critical">{criticalCount}</div>
            <p className="text-xs text-muted-foreground">Score 80+</p>
          </CardContent>
        </Card>

        <Card className="border-orange-200 dark:border-orange-900">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">High</CardTitle>
            <AlertTriangle className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600" data-testid="text-high">{highCount}</div>
            <p className="text-xs text-muted-foreground">Score 60-79</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Medium</CardTitle>
            <Shield className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-yellow-600" data-testid="text-medium">{mediumCount}</div>
            <p className="text-xs text-muted-foreground">Score 40-59</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Low/Minimal</CardTitle>
            <Shield className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-low">{lowCount}</div>
            <p className="text-xs text-muted-foreground">Score 0-39</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Risk Score Details</CardTitle>
          <CardDescription>Breakdown of risk factors for each dashboard</CardDescription>
        </CardHeader>
        <CardContent>
          {riskScores.length > 0 ? (
            <div className="overflow-x-auto -mx-4 md:mx-0">
            <Table className="min-w-[800px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Dashboard</TableHead>
                  <TableHead>Overall Score</TableHead>
                  <TableHead>Risk Level</TableHead>
                  <TableHead>Complexity</TableHead>
                  <TableHead>Dependencies</TableHead>
                  <TableHead>Security</TableHead>
                  <TableHead>Data Volume</TableHead>
                  <TableHead>Last Calculated</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {riskScores.map((score) => {
                  const job = jobs.find(j => j.id === score.jobId);
                  return (
                    <TableRow key={score.id}>
                      <TableCell className="font-medium">{job?.name || "Unknown"}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress value={score.overallScore} className="w-16 h-2" />
                          <span className="font-bold">{score.overallScore}</span>
                        </div>
                      </TableCell>
                      <TableCell>{getRiskBadge(score.riskLevel)}</TableCell>
                      <TableCell>
                        <span className="text-sm">{score.complexityScore || 0}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm">{score.dependencyScore || 0}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm">{score.securityScore || 0}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm">{score.dataVolumeScore || 0}</span>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(score.lastCalculatedAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          {canEdit && (
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => score.jobId && calculateMutation.mutate(score.jobId)}
                              disabled={calculateMutation.isPending}
                              data-testid={`button-recalculate-${score.id}`}
                            >
                              <RefreshCw className={`h-4 w-4 ${calculateMutation.isPending ? "animate-spin" : ""}`} />
                            </Button>
                          )}
                          {canDelete && (
                            <Button 
                              size="icon" 
                              variant="ghost"
                              onClick={() => deleteMutation.mutate(score.id)}
                              data-testid={`button-delete-${score.id}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <Calculator className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No risk scores calculated yet</p>
              <p className="text-sm">Click "Calculate All Scores" to analyze all dashboards</p>
            </div>
          )}
        </CardContent>
      </Card>

      {canEdit && jobs.length > 0 && riskScores.length < jobs.length && (
        <Card>
          <CardHeader>
            <CardTitle>Dashboards Without Risk Scores</CardTitle>
            <CardDescription>Calculate scores for individual dashboards</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 md:grid-cols-3">
              {jobs
                .filter(job => !riskScores.find(r => r.jobId === job.id))
                .slice(0, 12)
                .map((job) => (
                  <div key={job.id} className="flex items-center justify-between p-3 border rounded-lg">
                    <span className="text-sm font-medium truncate">{job.name}</span>
                    <Button 
                      size="sm" 
                      variant="outline"
                      onClick={() => calculateMutation.mutate(job.id)}
                      disabled={calculateMutation.isPending}
                      data-testid={`button-calculate-${job.id}`}
                    >
                      <Calculator className="h-4 w-4 mr-1" />
                      Calculate
                    </Button>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
