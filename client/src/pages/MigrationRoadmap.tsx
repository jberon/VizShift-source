import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Calendar,
  Plus,
  MoreVertical,
  Edit,
  Trash2,
  CheckCircle,
  Clock,
  Play,
  Pause,
  Target,
  Users,
  FileText,
  ChevronRight,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { MigrationPhase, ConversionJob } from "@shared/schema";

const phaseStatusConfig: Record<string, { icon: typeof Clock; color: string; label: string; bgColor: string }> = {
  planning: { icon: Target, color: "text-blue-500", label: "Planning", bgColor: "bg-blue-100 dark:bg-blue-900/30" },
  in_progress: { icon: Play, color: "text-green-500", label: "In Progress", bgColor: "bg-green-100 dark:bg-green-900/30" },
  validation: { icon: CheckCircle, color: "text-yellow-500", label: "Validation", bgColor: "bg-yellow-100 dark:bg-yellow-900/30" },
  completed: { icon: CheckCircle, color: "text-green-600", label: "Completed", bgColor: "bg-green-100 dark:bg-green-900/30" },
  on_hold: { icon: Pause, color: "text-gray-500", label: "On Hold", bgColor: "bg-gray-100 dark:bg-gray-900/30" },
};

interface PhaseWithCounts extends MigrationPhase {
  dashboardCount: number;
  approvedCount: number;
}

interface PhaseDetail extends MigrationPhase {
  dashboards: Array<{
    signoffStatus: string;
    signoffBy: string | null;
    dashboard: ConversionJob | null;
  }>;
}

export default function MigrationRoadmap() {
  const { toast } = useToast();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedPhase, setSelectedPhase] = useState<string | null>(null);
  const [newPhase, setNewPhase] = useState({
    name: "",
    description: "",
    waveNumber: 1,
    owner: "",
    targetStartDate: "",
    targetEndDate: "",
  });

  const { data: phases, isLoading } = useQuery<PhaseWithCounts[]>({
    queryKey: ["/api/migration-phases"],
  });

  const { data: phaseDetail } = useQuery<PhaseDetail>({
    queryKey: ["/api/migration-phases", selectedPhase],
    enabled: !!selectedPhase,
  });

  const { data: jobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: typeof newPhase) => {
      return apiRequest("POST", "/api/migration-phases", {
        ...data,
        targetStartDate: data.targetStartDate ? new Date(data.targetStartDate) : null,
        targetEndDate: data.targetEndDate ? new Date(data.targetEndDate) : null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/migration-phases"] });
      setIsCreateOpen(false);
      setNewPhase({ name: "", description: "", waveNumber: 1, owner: "", targetStartDate: "", targetEndDate: "" });
      toast({ title: "Migration phase created" });
    },
    onError: () => {
      toast({ title: "Failed to create phase", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<MigrationPhase> }) => {
      return apiRequest("PATCH", `/api/migration-phases/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/migration-phases"] });
      toast({ title: "Phase updated" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/migration-phases/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/migration-phases"] });
      toast({ title: "Phase deleted" });
    },
  });

  const assignMutation = useMutation({
    mutationFn: async ({ jobId, phaseId }: { jobId: string; phaseId: string }) => {
      return apiRequest("POST", "/api/phase-assignments", { jobId, phaseId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/migration-phases"] });
      toast({ title: "Dashboard assigned to phase" });
    },
  });

  const stats = {
    total: phases?.length || 0,
    inProgress: phases?.filter((p) => p.status === "in_progress").length || 0,
    completed: phases?.filter((p) => p.status === "completed").length || 0,
    totalDashboards: phases?.reduce((sum, p) => sum + p.dashboardCount, 0) || 0,
  };

  const formatDate = (date: Date | string | null) => {
    if (!date) return "-";
    return new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Migration Roadmap</h1>
          <p className="text-muted-foreground">
            Plan and track dashboard migration phases with stakeholder sign-offs
          </p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-phase">
              <Plus className="mr-2 h-4 w-4" />
              Add Phase
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Create Migration Phase</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="text-sm font-medium">Phase Name</label>
                  <Input
                    data-testid="input-phase-name"
                    value={newPhase.name}
                    onChange={(e) => setNewPhase({ ...newPhase, name: e.target.value })}
                    placeholder="Wave 1 - Critical Dashboards"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Wave Number</label>
                  <Input
                    data-testid="input-wave-number"
                    type="number"
                    min={1}
                    value={newPhase.waveNumber}
                    onChange={(e) => setNewPhase({ ...newPhase, waveNumber: parseInt(e.target.value) || 1 })}
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Owner</label>
                  <Input
                    data-testid="input-phase-owner"
                    value={newPhase.owner}
                    onChange={(e) => setNewPhase({ ...newPhase, owner: e.target.value })}
                    placeholder="John Smith"
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium">Description</label>
                <Textarea
                  data-testid="input-phase-description"
                  value={newPhase.description}
                  onChange={(e) => setNewPhase({ ...newPhase, description: e.target.value })}
                  placeholder="Migrate all regulatory and compliance dashboards..."
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Target Start</label>
                  <Input
                    data-testid="input-start-date"
                    type="date"
                    value={newPhase.targetStartDate}
                    onChange={(e) => setNewPhase({ ...newPhase, targetStartDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Target End</label>
                  <Input
                    data-testid="input-end-date"
                    type="date"
                    value={newPhase.targetEndDate}
                    onChange={(e) => setNewPhase({ ...newPhase, targetEndDate: e.target.value })}
                  />
                </div>
              </div>
              <Button
                className="w-full"
                onClick={() => createMutation.mutate(newPhase)}
                disabled={!newPhase.name || createMutation.isPending}
                data-testid="button-create-phase"
              >
                {createMutation.isPending ? "Creating..." : "Create Phase"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Phases</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-phases">{stats.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">In Progress</CardTitle>
            <Play className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-in-progress">{stats.inProgress}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Completed</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-completed">{stats.completed}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Dashboards</CardTitle>
            <FileText className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-dashboards">{stats.totalDashboards}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <h2 className="text-lg font-semibold">Migration Waves</h2>
          {isLoading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-40 w-full" />
              ))}
            </div>
          ) : phases?.length === 0 ? (
            <Card>
              <CardContent className="text-center py-12">
                <Calendar className="mx-auto h-12 w-12 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-semibold">No migration phases</h3>
                <p className="text-muted-foreground">
                  Create your first phase to start planning the migration.
                </p>
              </CardContent>
            </Card>
          ) : (
            phases?.map((phase) => {
              const statusConfig = phaseStatusConfig[phase.status];
              const StatusIcon = statusConfig?.icon || Clock;
              const progress = phase.dashboardCount > 0
                ? Math.round((phase.approvedCount / phase.dashboardCount) * 100)
                : 0;
              return (
                <Card
                  key={phase.id}
                  className={`cursor-pointer transition-colors hover:border-primary/50 ${selectedPhase === phase.id ? "border-primary" : ""}`}
                  onClick={() => setSelectedPhase(phase.id)}
                  data-testid={`card-phase-${phase.id}`}
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <Badge variant="outline" className="text-lg font-bold px-3">
                          Wave {phase.waveNumber}
                        </Badge>
                        <CardTitle className="text-lg">{phase.name}</CardTitle>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge className={statusConfig?.bgColor}>
                          <StatusIcon className={`mr-1 h-3 w-3 ${statusConfig?.color}`} />
                          {statusConfig?.label}
                        </Badge>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                            <Button variant="ghost" size="icon">
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={(e) => {
                              e.stopPropagation();
                              updateMutation.mutate({ id: phase.id, data: { status: "in_progress" } });
                            }}>
                              <Play className="mr-2 h-4 w-4" />
                              Start Phase
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={(e) => {
                              e.stopPropagation();
                              updateMutation.mutate({ id: phase.id, data: { status: "completed" } });
                            }}>
                              <CheckCircle className="mr-2 h-4 w-4" />
                              Mark Complete
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteMutation.mutate(phase.id);
                              }}
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {phase.description && (
                      <p className="text-sm text-muted-foreground">{phase.description}</p>
                    )}
                    <div className="flex items-center gap-6 text-sm">
                      <div className="flex items-center gap-2">
                        <Calendar className="h-4 w-4 text-muted-foreground" />
                        <span>{formatDate(phase.targetStartDate)} - {formatDate(phase.targetEndDate)}</span>
                      </div>
                      {phase.owner && (
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4 text-muted-foreground" />
                          <span>{phase.owner}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        <span>{phase.dashboardCount} dashboards</span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm">
                        <span>Sign-off Progress</span>
                        <span className="font-medium">{phase.approvedCount}/{phase.dashboardCount} approved</span>
                      </div>
                      <Progress value={progress} className="h-2" />
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>

        <div className="space-y-4">
          <h2 className="text-lg font-semibold">Phase Details</h2>
          {selectedPhase && phaseDetail ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{phaseDetail.name}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <h4 className="font-medium mb-2">Assigned Dashboards</h4>
                  {phaseDetail.dashboards?.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No dashboards assigned yet</p>
                  ) : (
                    <div className="space-y-2">
                      {phaseDetail.dashboards?.map((assignment) => (
                        <div
                          key={assignment.dashboard?.id}
                          className="flex items-center justify-between p-2 rounded bg-muted/50"
                        >
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                            <span className="text-sm">{assignment.dashboard?.name}</span>
                          </div>
                          <Badge variant={assignment.signoffStatus === "approved" ? "default" : "secondary"}>
                            {assignment.signoffStatus}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h4 className="font-medium mb-2">Assign Dashboard</h4>
                  <Select onValueChange={(jobId) => assignMutation.mutate({ jobId, phaseId: selectedPhase })}>
                    <SelectTrigger data-testid="select-assign-dashboard">
                      <SelectValue placeholder="Select dashboard to assign" />
                    </SelectTrigger>
                    <SelectContent>
                      {jobs?.filter((j) => j.status === "completed").map((job) => (
                        <SelectItem key={job.id} value={job.id}>{job.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="text-center py-12">
                <ChevronRight className="mx-auto h-12 w-12 text-muted-foreground" />
                <p className="mt-4 text-muted-foreground">
                  Select a phase to view details
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
