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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { MessageSquare, CheckSquare, GraduationCap, Plus, Trash2, Send, Calendar, Clock, Users } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/contexts/UserRoleContext";
import type { Communication, ChecklistItem, TrainingSchedule, MigrationPhase } from "@shared/schema";

export default function CommunicationHubPage() {
  const { toast } = useToast();
  const { canEdit, canDelete } = useUserRole();
  const [activeTab, setActiveTab] = useState("communications");
  const [isCommDialogOpen, setIsCommDialogOpen] = useState(false);
  const [isChecklistDialogOpen, setIsChecklistDialogOpen] = useState(false);
  const [isTrainingDialogOpen, setIsTrainingDialogOpen] = useState(false);

  const [commForm, setCommForm] = useState({
    title: "",
    type: "notification" as "notification" | "announcement" | "go_live_checklist" | "training_schedule" | "status_update",
    content: "",
    department: "",
  });

  const [checklistForm, setChecklistForm] = useState({
    title: "",
    description: "",
    department: "",
    assignedTo: "",
    dueDate: "",
  });

  const [trainingForm, setTrainingForm] = useState({
    title: "",
    description: "",
    department: "",
    instructor: "",
    location: "",
    isVirtual: false,
    meetingLink: "",
    scheduledAt: "",
    durationMinutes: "60",
    maxAttendees: "",
  });

  const { data: communications = [], isLoading: commLoading } = useQuery<Communication[]>({
    queryKey: ["/api/communications"],
  });

  const { data: checklistItems = [], isLoading: checklistLoading } = useQuery<ChecklistItem[]>({
    queryKey: ["/api/checklist-items"],
  });

  const { data: trainingSchedules = [], isLoading: trainingLoading } = useQuery<TrainingSchedule[]>({
    queryKey: ["/api/training-schedules"],
  });

  const { data: phases = [] } = useQuery<MigrationPhase[]>({
    queryKey: ["/api/migration-phases"],
  });

  const createCommMutation = useMutation({
    mutationFn: (data: Partial<Communication>) => apiRequest("POST", "/api/communications", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/communications"] });
      setIsCommDialogOpen(false);
      setCommForm({ title: "", type: "notification", content: "", department: "" });
      toast({ title: "Communication created" });
    },
  });

  const deleteCommMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/communications/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/communications"] });
      toast({ title: "Communication deleted" });
    },
  });

  const sendCommMutation = useMutation({
    mutationFn: (id: string) => apiRequest("PATCH", `/api/communications/${id}`, { status: "sent", sentAt: new Date() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/communications"] });
      toast({ title: "Communication sent" });
    },
  });

  const createChecklistMutation = useMutation({
    mutationFn: (data: Partial<ChecklistItem>) => apiRequest("POST", "/api/checklist-items", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-items"] });
      setIsChecklistDialogOpen(false);
      setChecklistForm({ title: "", description: "", department: "", assignedTo: "", dueDate: "" });
      toast({ title: "Checklist item created" });
    },
  });

  const updateChecklistMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<ChecklistItem> }) => 
      apiRequest("PATCH", `/api/checklist-items/${id}`, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-items"] });
    },
  });

  const deleteChecklistMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/checklist-items/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-items"] });
      toast({ title: "Checklist item deleted" });
    },
  });

  const createTrainingMutation = useMutation({
    mutationFn: (data: Partial<TrainingSchedule>) => apiRequest("POST", "/api/training-schedules", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/training-schedules"] });
      setIsTrainingDialogOpen(false);
      setTrainingForm({ title: "", description: "", department: "", instructor: "", location: "", isVirtual: false, meetingLink: "", scheduledAt: "", durationMinutes: "60", maxAttendees: "" });
      toast({ title: "Training session created" });
    },
  });

  const deleteTrainingMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/training-schedules/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/training-schedules"] });
      toast({ title: "Training session deleted" });
    },
  });

  const handleCommSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commForm.title) {
      toast({ title: "Title is required", variant: "destructive" });
      return;
    }
    createCommMutation.mutate({
      title: commForm.title,
      type: commForm.type,
      content: commForm.content || undefined,
      department: commForm.department || undefined,
      status: "draft",
    });
  };

  const handleChecklistSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checklistForm.title) {
      toast({ title: "Title is required", variant: "destructive" });
      return;
    }
    createChecklistMutation.mutate({
      title: checklistForm.title,
      description: checklistForm.description || undefined,
      department: checklistForm.department || undefined,
      assignedTo: checklistForm.assignedTo || undefined,
      dueDate: checklistForm.dueDate ? new Date(checklistForm.dueDate) : undefined,
    });
  };

  const handleTrainingSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainingForm.title || !trainingForm.scheduledAt) {
      toast({ title: "Title and date are required", variant: "destructive" });
      return;
    }
    createTrainingMutation.mutate({
      title: trainingForm.title,
      description: trainingForm.description || undefined,
      department: trainingForm.department || undefined,
      instructor: trainingForm.instructor || undefined,
      location: trainingForm.location || undefined,
      isVirtual: trainingForm.isVirtual ? 1 : 0,
      meetingLink: trainingForm.meetingLink || undefined,
      scheduledAt: new Date(trainingForm.scheduledAt),
      durationMinutes: parseInt(trainingForm.durationMinutes) || 60,
      maxAttendees: trainingForm.maxAttendees ? parseInt(trainingForm.maxAttendees) : undefined,
    });
  };

  const getCommStatusBadge = (status: string) => {
    switch (status) {
      case "sent":
        return <Badge className="bg-green-500">Sent</Badge>;
      case "scheduled":
        return <Badge className="bg-blue-500">Scheduled</Badge>;
      case "completed":
        return <Badge className="bg-gray-500">Completed</Badge>;
      default:
        return <Badge variant="secondary">Draft</Badge>;
    }
  };

  const isLoading = commLoading || checklistLoading || trainingLoading;

  const completedChecklist = checklistItems.filter(item => item.isCompleted).length;
  const pendingChecklist = checklistItems.filter(item => !item.isCompleted).length;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Communication Hub</h1>
          <p className="text-muted-foreground">Stakeholder notifications, checklists, and training schedules</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Communications</CardTitle>
            <MessageSquare className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-comm-count">{communications.length}</div>
            <p className="text-xs text-muted-foreground">Total messages</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Checklist Items</CardTitle>
            <CheckSquare className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-checklist-count">
              {completedChecklist}/{checklistItems.length}
            </div>
            <p className="text-xs text-muted-foreground">Completed</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Pending Tasks</CardTitle>
            <Clock className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600" data-testid="text-pending-count">{pendingChecklist}</div>
            <p className="text-xs text-muted-foreground">Items to complete</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Training Sessions</CardTitle>
            <GraduationCap className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-training-count">{trainingSchedules.length}</div>
            <p className="text-xs text-muted-foreground">Scheduled</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="communications" data-testid="tab-communications">
            <MessageSquare className="h-4 w-4 mr-2" />
            Communications
          </TabsTrigger>
          <TabsTrigger value="checklists" data-testid="tab-checklists">
            <CheckSquare className="h-4 w-4 mr-2" />
            Go-Live Checklists
          </TabsTrigger>
          <TabsTrigger value="training" data-testid="tab-training">
            <GraduationCap className="h-4 w-4 mr-2" />
            Training Schedules
          </TabsTrigger>
        </TabsList>

        <TabsContent value="communications" className="space-y-4">
          <div className="flex justify-end">
            <Dialog open={canEdit && isCommDialogOpen} onOpenChange={setIsCommDialogOpen}>
              {canEdit && (
                <DialogTrigger asChild>
                  <Button data-testid="button-add-comm">
                    <Plus className="mr-2 h-4 w-4" />
                    New Communication
                  </Button>
                </DialogTrigger>
              )}
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create Communication</DialogTitle>
                  <DialogDescription>Send notifications to stakeholders</DialogDescription>
                </DialogHeader>
                <form onSubmit={handleCommSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label>Title *</Label>
                    <Input 
                      value={commForm.title} 
                      onChange={(e) => setCommForm({ ...commForm, title: e.target.value })}
                      placeholder="Communication title"
                      required
                      data-testid="input-comm-title"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Type</Label>
                      <Select value={commForm.type} onValueChange={(v: typeof commForm.type) => setCommForm({ ...commForm, type: v })}>
                        <SelectTrigger data-testid="select-comm-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="notification">Notification</SelectItem>
                          <SelectItem value="announcement">Announcement</SelectItem>
                          <SelectItem value="status_update">Status Update</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Department</Label>
                      <Input 
                        value={commForm.department} 
                        onChange={(e) => setCommForm({ ...commForm, department: e.target.value })}
                        placeholder="Target department"
                        data-testid="input-comm-dept"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Content</Label>
                    <Textarea 
                      value={commForm.content} 
                      onChange={(e) => setCommForm({ ...commForm, content: e.target.value })}
                      placeholder="Message content"
                      data-testid="input-comm-content"
                    />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setIsCommDialogOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={createCommMutation.isPending} data-testid="button-submit-comm">
                      Create
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <Card>
            <CardContent className="pt-6">
              {communications.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Title</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {communications.map((comm) => (
                      <TableRow key={comm.id}>
                        <TableCell className="font-medium">{comm.title}</TableCell>
                        <TableCell><Badge variant="outline">{comm.type}</Badge></TableCell>
                        <TableCell>{comm.department || "-"}</TableCell>
                        <TableCell>{getCommStatusBadge(comm.status)}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {new Date(comm.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            {canEdit && comm.status === "draft" && (
                              <Button size="sm" variant="outline" onClick={() => sendCommMutation.mutate(comm.id)}>
                                <Send className="h-4 w-4 mr-1" />
                                Send
                              </Button>
                            )}
                            {canDelete && (
                              <Button size="icon" variant="ghost" onClick={() => deleteCommMutation.mutate(comm.id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <MessageSquare className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p>No communications yet</p>
                  <p className="text-sm mb-4">Create communications to keep stakeholders informed</p>
                  {canEdit && (
                    <Button onClick={() => setIsCommDialogOpen(true)} data-testid="button-empty-add-comm">
                      <Plus className="mr-2 h-4 w-4" />
                      Create Your First Communication
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="checklists" className="space-y-4">
          <div className="flex justify-end">
            <Dialog open={canEdit && isChecklistDialogOpen} onOpenChange={setIsChecklistDialogOpen}>
              {canEdit && (
                <DialogTrigger asChild>
                  <Button data-testid="button-add-checklist">
                    <Plus className="mr-2 h-4 w-4" />
                    Add Checklist Item
                  </Button>
                </DialogTrigger>
              )}
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Add Checklist Item</DialogTitle>
                  <DialogDescription>Create a go-live checklist task</DialogDescription>
                </DialogHeader>
                <form onSubmit={handleChecklistSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label>Title *</Label>
                    <Input 
                      value={checklistForm.title} 
                      onChange={(e) => setChecklistForm({ ...checklistForm, title: e.target.value })}
                      placeholder="Task title"
                      required
                      data-testid="input-checklist-title"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Description</Label>
                    <Textarea 
                      value={checklistForm.description} 
                      onChange={(e) => setChecklistForm({ ...checklistForm, description: e.target.value })}
                      placeholder="Task description"
                      data-testid="input-checklist-desc"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Assigned To</Label>
                      <Input 
                        value={checklistForm.assignedTo} 
                        onChange={(e) => setChecklistForm({ ...checklistForm, assignedTo: e.target.value })}
                        placeholder="Assignee name"
                        data-testid="input-checklist-assignee"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Due Date</Label>
                      <Input 
                        type="date"
                        value={checklistForm.dueDate} 
                        onChange={(e) => setChecklistForm({ ...checklistForm, dueDate: e.target.value })}
                        data-testid="input-checklist-due"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setIsChecklistDialogOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={createChecklistMutation.isPending} data-testid="button-submit-checklist">
                      Add Item
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <Card>
            <CardContent className="pt-6">
              {checklistItems.length > 0 ? (
                <div className="space-y-3">
                  {checklistItems.map((item) => (
                    <div key={item.id} className={`flex items-center gap-3 p-3 border rounded-lg ${item.isCompleted ? "bg-muted/50" : ""}`}>
                      <Checkbox 
                        checked={!!item.isCompleted}
                        disabled={!canEdit}
                        onCheckedChange={(checked) => updateChecklistMutation.mutate({
                          id: item.id,
                          updates: { 
                            isCompleted: checked ? 1 : 0,
                            completedAt: checked ? new Date() : undefined,
                          }
                        })}
                        data-testid={`checkbox-${item.id}`}
                      />
                      <div className="flex-1">
                        <p className={`font-medium ${item.isCompleted ? "line-through text-muted-foreground" : ""}`}>
                          {item.title}
                        </p>
                        {item.description && (
                          <p className="text-sm text-muted-foreground">{item.description}</p>
                        )}
                        <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                          {item.assignedTo && <span>Assigned: {item.assignedTo}</span>}
                          {item.dueDate && <span>Due: {new Date(item.dueDate).toLocaleDateString()}</span>}
                        </div>
                      </div>
                      {canDelete && (
                        <Button size="icon" variant="ghost" onClick={() => deleteChecklistMutation.mutate(item.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <CheckSquare className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p>No checklist items yet</p>
                  <p className="text-sm mb-4">Create go-live checklist items to track launch readiness</p>
                  {canEdit && (
                    <Button onClick={() => setIsChecklistDialogOpen(true)} data-testid="button-empty-add-checklist">
                      <Plus className="mr-2 h-4 w-4" />
                      Create Your First Checklist Item
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="training" className="space-y-4">
          <div className="flex justify-end">
            <Dialog open={canEdit && isTrainingDialogOpen} onOpenChange={setIsTrainingDialogOpen}>
              {canEdit && (
                <DialogTrigger asChild>
                  <Button data-testid="button-add-training">
                    <Plus className="mr-2 h-4 w-4" />
                    Schedule Training
                  </Button>
                </DialogTrigger>
              )}
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Schedule Training Session</DialogTitle>
                  <DialogDescription>Create a training session for users</DialogDescription>
                </DialogHeader>
                <form onSubmit={handleTrainingSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label>Title *</Label>
                    <Input 
                      value={trainingForm.title} 
                      onChange={(e) => setTrainingForm({ ...trainingForm, title: e.target.value })}
                      placeholder="Training title"
                      required
                      data-testid="input-training-title"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Date/Time *</Label>
                      <Input 
                        type="datetime-local"
                        value={trainingForm.scheduledAt} 
                        onChange={(e) => setTrainingForm({ ...trainingForm, scheduledAt: e.target.value })}
                        required
                        data-testid="input-training-date"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Duration (min)</Label>
                      <Input 
                        type="number"
                        value={trainingForm.durationMinutes} 
                        onChange={(e) => setTrainingForm({ ...trainingForm, durationMinutes: e.target.value })}
                        data-testid="input-training-duration"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Instructor</Label>
                      <Input 
                        value={trainingForm.instructor} 
                        onChange={(e) => setTrainingForm({ ...trainingForm, instructor: e.target.value })}
                        placeholder="Instructor name"
                        data-testid="input-training-instructor"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Department</Label>
                      <Input 
                        value={trainingForm.department} 
                        onChange={(e) => setTrainingForm({ ...trainingForm, department: e.target.value })}
                        placeholder="Target department"
                        data-testid="input-training-dept"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox 
                      checked={trainingForm.isVirtual}
                      onCheckedChange={(checked) => setTrainingForm({ ...trainingForm, isVirtual: !!checked })}
                      data-testid="checkbox-virtual"
                    />
                    <Label>Virtual Session</Label>
                  </div>
                  {trainingForm.isVirtual && (
                    <div className="space-y-2">
                      <Label>Meeting Link</Label>
                      <Input 
                        value={trainingForm.meetingLink} 
                        onChange={(e) => setTrainingForm({ ...trainingForm, meetingLink: e.target.value })}
                        placeholder="https://..."
                        data-testid="input-training-link"
                      />
                    </div>
                  )}
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setIsTrainingDialogOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={createTrainingMutation.isPending} data-testid="button-submit-training">
                      Schedule
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <Card>
            <CardContent className="pt-6">
              {trainingSchedules.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {trainingSchedules.map((training) => (
                    <Card key={training.id} className="border">
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-lg">{training.title}</CardTitle>
                          {canDelete && (
                            <Button size="icon" variant="ghost" onClick={() => deleteTrainingMutation.mutate(training.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                        <CardDescription>{training.description}</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-2 text-sm">
                          <div className="flex items-center gap-2">
                            <Calendar className="h-4 w-4 text-muted-foreground" />
                            {new Date(training.scheduledAt).toLocaleString()}
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4 text-muted-foreground" />
                            {training.durationMinutes} minutes
                          </div>
                          {training.instructor && (
                            <div className="flex items-center gap-2">
                              <Users className="h-4 w-4 text-muted-foreground" />
                              {training.instructor}
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            {training.isVirtual ? (
                              <Badge variant="secondary">Virtual</Badge>
                            ) : (
                              <Badge variant="outline">In-Person</Badge>
                            )}
                            {training.department && <Badge variant="outline">{training.department}</Badge>}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <GraduationCap className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p>No training sessions scheduled</p>
                  <p className="text-sm mb-4">Schedule training sessions for Power BI adoption</p>
                  <Button onClick={() => setIsTrainingDialogOpen(true)} data-testid="button-empty-add-training">
                    <Plus className="mr-2 h-4 w-4" />
                    Schedule Your First Training
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
