import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, TrendingUp, GraduationCap, AlertTriangle, Plus, Trash2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/contexts/UserRoleContext";
import type { AdoptionAnalytics, ConversionJob } from "@shared/schema";

const EMPTY_ADOPTION_FORM = {
  jobId: "",
  dashboardName: "",
  department: "",
  qlikViewCount: "",
  powerbiViewCount: "",
  uniqueUsers: "",
  trainingCompleted: "",
  trainingNeeded: "",
  notes: "",
};

export default function AdoptionAnalyticsPage() {
  const { toast } = useToast();
  const { canEdit, canDelete } = useUserRole();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState({ ...EMPTY_ADOPTION_FORM });

  const { data: analytics = [], isLoading } = useQuery<AdoptionAnalytics[]>({
    queryKey: ["/api/adoption-analytics"],
  });

  const { data: summary } = useQuery<{ totalDashboards: number; avgAdoptionRate: number; lowAdoptionCount: number; trainingNeeded: number }>({
    queryKey: ["/api/adoption-analytics/summary"],
  });

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<AdoptionAnalytics>) => {
      if (!canEdit) throw new Error("Edit permission is required");
      return apiRequest("POST", "/api/adoption-analytics", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/adoption-analytics"] });
      setIsDialogOpen(false);
      resetForm();
      toast({ title: "Adoption entry created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create adoption entry", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => {
      if (!canDelete) throw new Error("Delete permission is required");
      return apiRequest("DELETE", `/api/adoption-analytics/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/adoption-analytics"] });
      toast({ title: "Adoption entry deleted" });
    },
  });

  const resetForm = () => {
    setFormData({ ...EMPTY_ADOPTION_FORM });
  };

  useEffect(() => {
    if (canEdit) return;
    setIsDialogOpen(false);
    setFormData({ ...EMPTY_ADOPTION_FORM });
  }, [canEdit]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!formData.dashboardName) {
      toast({ title: "Dashboard name is required", variant: "destructive" });
      return;
    }
    
    const qlikViews = parseInt(formData.qlikViewCount) || 0;
    const powerbiViews = parseInt(formData.powerbiViewCount) || 0;
    const adoptionRate = qlikViews > 0 ? Math.round((powerbiViews / qlikViews) * 100) : 0;
    
    createMutation.mutate({
      jobId: formData.jobId && formData.jobId !== "none" ? formData.jobId : undefined,
      dashboardName: formData.dashboardName,
      department: formData.department || undefined,
      qlikViewCount: qlikViews,
      powerbiViewCount: powerbiViews,
      uniqueUsers: parseInt(formData.uniqueUsers) || 0,
      adoptionRate,
      trainingCompleted: parseInt(formData.trainingCompleted) || 0,
      trainingNeeded: parseInt(formData.trainingNeeded) || 0,
      notes: formData.notes || undefined,
    });
  };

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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold" data-testid="text-page-title">User Adoption Analytics</h1>
          <p className="text-muted-foreground">Track dashboard usage and training needs post-migration</p>
        </div>
        <Dialog open={canEdit && isDialogOpen} onOpenChange={setIsDialogOpen}>
          {canEdit && (
            <DialogTrigger asChild>
              <Button data-testid="button-add-analytics">
                <Plus className="mr-2 h-4 w-4" />
                Add Analytics
              </Button>
            </DialogTrigger>
          )}
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Add Adoption Analytics</DialogTitle>
              <DialogDescription>Track usage patterns for a migrated dashboard</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Dashboard Name *</Label>
                  <Input 
                    value={formData.dashboardName} 
                    onChange={(e) => setFormData({ ...formData, dashboardName: e.target.value })}
                    placeholder="Dashboard name"
                    required
                    data-testid="input-dashboard-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Linked Job</Label>
                  <Select value={formData.jobId} onValueChange={(v) => setFormData({ ...formData, jobId: v })}>
                    <SelectTrigger data-testid="select-job">
                      <SelectValue placeholder="Select job" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {jobs.map((job) => (
                        <SelectItem key={job.id} value={job.id}>{job.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Department</Label>
                <Input 
                  value={formData.department} 
                  onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  placeholder="e.g., Finance, Clinical, IT"
                  data-testid="input-department"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Qlik View Count</Label>
                  <Input 
                    type="number"
                    value={formData.qlikViewCount} 
                    onChange={(e) => setFormData({ ...formData, qlikViewCount: e.target.value })}
                    placeholder="Monthly views in Qlik"
                    data-testid="input-qlik-views"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Power BI View Count</Label>
                  <Input 
                    type="number"
                    value={formData.powerbiViewCount} 
                    onChange={(e) => setFormData({ ...formData, powerbiViewCount: e.target.value })}
                    placeholder="Monthly views in Power BI"
                    data-testid="input-powerbi-views"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label>Unique Users</Label>
                  <Input 
                    type="number"
                    value={formData.uniqueUsers} 
                    onChange={(e) => setFormData({ ...formData, uniqueUsers: e.target.value })}
                    data-testid="input-unique-users"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Training Completed</Label>
                  <Input 
                    type="number"
                    value={formData.trainingCompleted} 
                    onChange={(e) => setFormData({ ...formData, trainingCompleted: e.target.value })}
                    data-testid="input-training-completed"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Training Needed</Label>
                  <Input 
                    type="number"
                    value={formData.trainingNeeded} 
                    onChange={(e) => setFormData({ ...formData, trainingNeeded: e.target.value })}
                    data-testid="input-training-needed"
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createMutation.isPending} data-testid="button-submit">
                  {createMutation.isPending ? "Creating..." : "Create Entry"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Tracked Dashboards</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-dashboards">
              {summary?.totalDashboards || analytics.length}
            </div>
            <p className="text-xs text-muted-foreground">With usage data</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Avg Adoption Rate</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-avg-adoption">
              {Math.round(summary?.avgAdoptionRate || 0)}%
            </div>
            <Progress value={summary?.avgAdoptionRate || 0} className="mt-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Low Adoption</CardTitle>
            <AlertTriangle className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600" data-testid="text-low-adoption">
              {summary?.lowAdoptionCount || 0}
            </div>
            <p className="text-xs text-muted-foreground">Below 30% adoption</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Training Needed</CardTitle>
            <GraduationCap className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-training-needed">
              {summary?.trainingNeeded || 0}
            </div>
            <p className="text-xs text-muted-foreground">Users requiring training</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Dashboard Adoption</CardTitle>
          <CardDescription>Usage patterns for migrated dashboards</CardDescription>
        </CardHeader>
        <CardContent>
          {analytics.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dashboard</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Qlik Views</TableHead>
                  <TableHead>Power BI Views</TableHead>
                  <TableHead>Adoption Rate</TableHead>
                  <TableHead>Training Status</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {analytics.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="font-medium">{entry.dashboardName}</TableCell>
                    <TableCell>{entry.department || "-"}</TableCell>
                    <TableCell>{entry.qlikViewCount || 0}</TableCell>
                    <TableCell>{entry.powerbiViewCount || 0}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={entry.adoptionRate || 0} className="w-16 h-2" />
                        <Badge variant={(entry.adoptionRate || 0) >= 70 ? "default" : (entry.adoptionRate || 0) >= 30 ? "secondary" : "destructive"}>
                          {entry.adoptionRate || 0}%
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm">
                        {entry.trainingCompleted || 0}/{(entry.trainingCompleted || 0) + (entry.trainingNeeded || 0)}
                      </span>
                    </TableCell>
                    {canDelete && (
                      <TableCell>
                        <Button 
                          size="icon" 
                          variant="ghost"
                          onClick={() => deleteMutation.mutate(entry.id)}
                          data-testid={`button-delete-${entry.id}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <Users className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No adoption data yet</p>
              <p className="text-sm mb-4">Add analytics to track dashboard usage after migration</p>
              {canEdit && (
                <Button onClick={() => setIsDialogOpen(true)} data-testid="button-empty-add-adoption">
                  <Plus className="mr-2 h-4 w-4" />
                  Track Your First Dashboard
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
