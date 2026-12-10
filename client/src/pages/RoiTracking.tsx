import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { DollarSign, Clock, TrendingUp, Plus, Trash2, Calculator } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/contexts/UserRoleContext";
import { ExportButtons } from "@/components/ExportButtons";
import { formatCurrency } from "@/lib/exportUtils";
import type { RoiTracking, ConversionJob } from "@shared/schema";

export default function RoiTrackingPage() {
  const { toast } = useToast();
  const { canEdit, canDelete, canExport } = useUserRole();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState({
    jobId: "",
    type: "hours_saved" as "hours_saved" | "license_cost" | "resource_utilization" | "custom",
    description: "",
    qlikCost: "",
    powerbiCost: "",
    estimatedHoursSaved: "",
    actualHoursSaved: "",
    conversionTimeMinutes: "",
    manualEffortMinutes: "",
    notes: "",
  });

  const { data: tracking = [], isLoading } = useQuery<RoiTracking[]>({
    queryKey: ["/api/roi-tracking"],
  });

  const { data: summary } = useQuery<{ totalHoursSaved: number; totalCostSavings: number; avgConversionTime: number; totalJobs: number }>({
    queryKey: ["/api/roi-tracking/summary"],
  });

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: Partial<RoiTracking>) => {
      console.log("Creating ROI entry with data:", data);
      return apiRequest("POST", "/api/roi-tracking", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/roi-tracking"] });
      setIsDialogOpen(false);
      resetForm();
      toast({ title: "ROI entry created successfully" });
    },
    onError: (error) => {
      console.error("ROI creation error:", error);
      toast({ title: "Failed to create ROI entry", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/roi-tracking/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/roi-tracking"] });
      toast({ title: "ROI entry deleted" });
    },
  });

  const resetForm = () => {
    setFormData({
      jobId: "",
      type: "hours_saved",
      description: "",
      qlikCost: "",
      powerbiCost: "",
      estimatedHoursSaved: "",
      actualHoursSaved: "",
      conversionTimeMinutes: "",
      manualEffortMinutes: "",
      notes: "",
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createMutation.mutate({
      jobId: formData.jobId && formData.jobId !== "none" ? formData.jobId : undefined,
      type: formData.type,
      description: formData.description || undefined,
      qlikCost: formData.qlikCost ? parseInt(formData.qlikCost) : undefined,
      powerbiCost: formData.powerbiCost ? parseInt(formData.powerbiCost) : undefined,
      estimatedHoursSaved: formData.estimatedHoursSaved ? parseInt(formData.estimatedHoursSaved) : undefined,
      actualHoursSaved: formData.actualHoursSaved ? parseInt(formData.actualHoursSaved) : undefined,
      conversionTimeMinutes: formData.conversionTimeMinutes ? parseInt(formData.conversionTimeMinutes) : undefined,
      manualEffortMinutes: formData.manualEffortMinutes ? parseInt(formData.manualEffortMinutes) : undefined,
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
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold" data-testid="text-page-title">ROI & Cost Tracking</h1>
          <p className="text-sm md:text-base text-muted-foreground">Track cost savings and hours saved from migration</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {canExport && (
            <ExportButtons
              title="ROI & Cost Tracking Report"
              subtitle="Migration Cost Savings Analysis"
              headers={["Type", "Description", "Qlik Cost", "Power BI Cost", "Hours Saved", "Savings"]}
              rows={tracking.map(t => [
                t.type,
                t.description || "N/A",
                t.qlikCost ? formatCurrency(t.qlikCost) : "N/A",
                t.powerbiCost ? formatCurrency(t.powerbiCost) : "N/A",
                t.actualHoursSaved || t.estimatedHoursSaved || 0,
                t.qlikCost && t.powerbiCost ? formatCurrency(t.qlikCost - t.powerbiCost) : "N/A",
              ])}
              summaryData={[
                { label: "Total Hours Saved", value: summary?.totalHoursSaved || 0 },
                { label: "Total Cost Savings", value: formatCurrency(summary?.totalCostSavings || 0) },
                { label: "Avg Conversion Time", value: `${summary?.avgConversionTime || 0} min` },
                { label: "Total Jobs Tracked", value: summary?.totalJobs || 0 },
              ]}
            />
          )}
          <Dialog open={canEdit && isDialogOpen} onOpenChange={setIsDialogOpen}>
            {canEdit && (
              <DialogTrigger asChild>
                <Button data-testid="button-add-roi">
                  <Plus className="mr-2 h-4 w-4" />
                  Add ROI Entry
                </Button>
              </DialogTrigger>
            )}
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Add ROI Entry</DialogTitle>
              <DialogDescription>Track cost savings or hours saved for a dashboard</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Type</Label>
                  <Select value={formData.type} onValueChange={(v: typeof formData.type) => setFormData({ ...formData, type: v })}>
                    <SelectTrigger data-testid="select-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hours_saved">Hours Saved</SelectItem>
                      <SelectItem value="license_cost">License Cost</SelectItem>
                      <SelectItem value="resource_utilization">Resource Utilization</SelectItem>
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Dashboard (Optional)</Label>
                  <Select value={formData.jobId} onValueChange={(v) => setFormData({ ...formData, jobId: v })}>
                    <SelectTrigger data-testid="select-job">
                      <SelectValue placeholder="Select dashboard" />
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
                <Label>Description</Label>
                <Input 
                  value={formData.description} 
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Description of savings"
                  data-testid="input-description"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Qlik Cost ($)</Label>
                  <Input 
                    type="number"
                    value={formData.qlikCost} 
                    onChange={(e) => setFormData({ ...formData, qlikCost: e.target.value })}
                    placeholder="Annual Qlik cost"
                    data-testid="input-qlik-cost"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Power BI Cost ($)</Label>
                  <Input 
                    type="number"
                    value={formData.powerbiCost} 
                    onChange={(e) => setFormData({ ...formData, powerbiCost: e.target.value })}
                    placeholder="Annual Power BI cost"
                    data-testid="input-powerbi-cost"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Estimated Hours Saved</Label>
                  <Input 
                    type="number"
                    value={formData.estimatedHoursSaved} 
                    onChange={(e) => setFormData({ ...formData, estimatedHoursSaved: e.target.value })}
                    data-testid="input-estimated-hours"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Actual Hours Saved</Label>
                  <Input 
                    type="number"
                    value={formData.actualHoursSaved} 
                    onChange={(e) => setFormData({ ...formData, actualHoursSaved: e.target.value })}
                    data-testid="input-actual-hours"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Conversion Time (min)</Label>
                  <Input 
                    type="number"
                    value={formData.conversionTimeMinutes} 
                    onChange={(e) => setFormData({ ...formData, conversionTimeMinutes: e.target.value })}
                    data-testid="input-conversion-time"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Manual Effort (min)</Label>
                  <Input 
                    type="number"
                    value={formData.manualEffortMinutes} 
                    onChange={(e) => setFormData({ ...formData, manualEffortMinutes: e.target.value })}
                    data-testid="input-manual-effort"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Notes</Label>
                <Textarea 
                  value={formData.notes} 
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Additional notes"
                  data-testid="input-notes"
                />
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
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Total Hours Saved</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-hours-saved">
              {summary?.totalHoursSaved || 0}
            </div>
            <p className="text-xs text-muted-foreground">Across all migrations</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Cost Savings</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-cost-savings">
              ${(summary?.totalCostSavings || 0).toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground">Annual license savings</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Avg Conversion Time</CardTitle>
            <Calculator className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-avg-time">
              {Math.round(summary?.avgConversionTime || 0)} min
            </div>
            <p className="text-xs text-muted-foreground">Per dashboard</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Tracked Entries</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-entries">
              {summary?.totalJobs || tracking.length}
            </div>
            <p className="text-xs text-muted-foreground">ROI data points</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>ROI Entries</CardTitle>
          <CardDescription>Individual cost and time tracking records</CardDescription>
        </CardHeader>
        <CardContent>
          {tracking.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Cost Savings</TableHead>
                  <TableHead>Hours Saved</TableHead>
                  <TableHead>Recorded</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tracking.map((entry) => {
                  const costSavings = (entry.qlikCost || 0) - (entry.powerbiCost || 0);
                  return (
                    <TableRow key={entry.id}>
                      <TableCell>
                        <Badge variant="secondary">{entry.type.replace("_", " ")}</Badge>
                      </TableCell>
                      <TableCell className="max-w-xs truncate">{entry.description || "-"}</TableCell>
                      <TableCell className={costSavings > 0 ? "text-green-600" : ""}>
                        {costSavings > 0 ? `+$${costSavings.toLocaleString()}` : costSavings < 0 ? `-$${Math.abs(costSavings).toLocaleString()}` : "-"}
                      </TableCell>
                      <TableCell>{entry.actualHoursSaved || entry.estimatedHoursSaved || "-"}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {new Date(entry.recordedAt).toLocaleDateString()}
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
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <DollarSign className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No ROI entries yet</p>
              <p className="text-sm mb-4">Add entries to track cost savings and hours saved</p>
              {canEdit && (
                <Button onClick={() => setIsDialogOpen(true)} data-testid="button-empty-add-roi">
                  <Plus className="mr-2 h-4 w-4" />
                  Add Your First ROI Entry
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
