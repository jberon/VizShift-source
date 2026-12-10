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
import { Shield, FileCheck, Clock, CheckCircle, XCircle, Plus, Trash2, Download } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/contexts/UserRoleContext";
import { ExportButtons } from "@/components/ExportButtons";
import { formatDate } from "@/lib/exportUtils";
import type { ComplianceCertification, ConversionJob, MigrationPhase } from "@shared/schema";

export default function ComplianceCertificationsPage() {
  const { toast } = useToast();
  const { canEdit, canDelete, canExport } = useUserRole();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    certificationType: "security",
    description: "",
    jobId: "",
    phaseId: "",
    notes: "",
  });

  const { data: certifications = [], isLoading } = useQuery<ComplianceCertification[]>({
    queryKey: ["/api/compliance-certifications"],
  });

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: phases = [] } = useQuery<MigrationPhase[]>({
    queryKey: ["/api/migration-phases"],
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<ComplianceCertification>) => apiRequest("POST", "/api/compliance-certifications", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/compliance-certifications"] });
      setIsDialogOpen(false);
      resetForm();
      toast({ title: "Certification created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create certification", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<ComplianceCertification> }) => 
      apiRequest("PATCH", `/api/compliance-certifications/${id}`, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/compliance-certifications"] });
      toast({ title: "Certification updated" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/compliance-certifications/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/compliance-certifications"] });
      toast({ title: "Certification deleted" });
    },
  });

  const resetForm = () => {
    setFormData({
      name: "",
      certificationType: "security",
      description: "",
      jobId: "",
      phaseId: "",
      notes: "",
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name) {
      toast({ title: "Name is required", variant: "destructive" });
      return;
    }
    createMutation.mutate({
      name: formData.name,
      certificationType: formData.certificationType,
      description: formData.description || undefined,
      jobId: formData.jobId && formData.jobId !== "none" ? formData.jobId : undefined,
      phaseId: formData.phaseId && formData.phaseId !== "none" ? formData.phaseId : undefined,
      notes: formData.notes || undefined,
      status: "pending",
    });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "approved":
        return <Badge className="bg-green-500">Approved</Badge>;
      case "in_review":
        return <Badge className="bg-blue-500">In Review</Badge>;
      case "rejected":
        return <Badge variant="destructive">Rejected</Badge>;
      case "expired":
        return <Badge variant="outline">Expired</Badge>;
      default:
        return <Badge variant="secondary">Pending</Badge>;
    }
  };

  const pendingCount = certifications.filter(c => c.status === "pending").length;
  const approvedCount = certifications.filter(c => c.status === "approved").length;
  const inReviewCount = certifications.filter(c => c.status === "in_review").length;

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
          <h1 className="text-2xl md:text-3xl font-bold" data-testid="text-page-title">Compliance Certifications</h1>
          <p className="text-sm md:text-base text-muted-foreground">Compliance audit packages and sign-off tracking</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {canExport && (
            <ExportButtons
              title="Compliance Certifications Report"
              subtitle="Compliance Certification Status"
              headers={["Name", "Type", "Status", "Reviewer", "Sign-off Date", "Created"]}
              rows={certifications.map(c => [
                c.name,
                c.certificationType.toUpperCase(),
                c.status,
                c.reviewedBy || "N/A",
                formatDate(c.approvedAt),
                formatDate(c.createdAt),
              ])}
              summaryData={[
                { label: "Total Certifications", value: certifications.length },
                { label: "Approved", value: approvedCount },
                { label: "In Review", value: inReviewCount },
                { label: "Pending", value: pendingCount },
              ]}
            />
          )}
          <Dialog open={canEdit && isDialogOpen} onOpenChange={setIsDialogOpen}>
            {canEdit && (
              <DialogTrigger asChild>
                <Button data-testid="button-add-certification">
                  <Plus className="mr-2 h-4 w-4" />
                  New Certification
                </Button>
              </DialogTrigger>
            )}
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Create Compliance Certification</DialogTitle>
              <DialogDescription>Track compliance sign-offs for dashboards or phases</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label>Certification Name *</Label>
                <Input 
                  value={formData.name} 
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g., Security Assessment Q1 2026"
                  required
                  data-testid="input-name"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Certification Type</Label>
                  <Select value={formData.certificationType} onValueChange={(v) => setFormData({ ...formData, certificationType: v })}>
                    <SelectTrigger data-testid="select-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="security_review">Security Compliance</SelectItem>
                      <SelectItem value="sox">SOX Compliance</SelectItem>
                      <SelectItem value="security">Security Review</SelectItem>
                      <SelectItem value="data_quality">Data Quality</SelectItem>
                      <SelectItem value="go_live">Go-Live Approval</SelectItem>
                      <SelectItem value="other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Migration Phase</Label>
                  <Select value={formData.phaseId} onValueChange={(v) => setFormData({ ...formData, phaseId: v })}>
                    <SelectTrigger data-testid="select-phase">
                      <SelectValue placeholder="Select phase" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {phases.map((phase) => (
                        <SelectItem key={phase.id} value={phase.id}>{phase.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Dashboard (Optional)</Label>
                <Select value={formData.jobId} onValueChange={(v) => setFormData({ ...formData, jobId: v })}>
                  <SelectTrigger data-testid="select-job">
                    <SelectValue placeholder="Select dashboard" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None (Phase-level)</SelectItem>
                    {jobs.map((job) => (
                      <SelectItem key={job.id} value={job.id}>{job.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Textarea 
                  value={formData.description} 
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Describe the certification requirements"
                  data-testid="input-description"
                />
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
                  {createMutation.isPending ? "Creating..." : "Create Certification"}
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
            <CardTitle className="text-sm font-medium">Total Certifications</CardTitle>
            <Shield className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total">{certifications.length}</div>
            <p className="text-xs text-muted-foreground">Compliance items tracked</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Pending Review</CardTitle>
            <Clock className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-yellow-600" data-testid="text-pending">{pendingCount}</div>
            <p className="text-xs text-muted-foreground">Awaiting sign-off</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">In Review</CardTitle>
            <FileCheck className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600" data-testid="text-in-review">{inReviewCount}</div>
            <p className="text-xs text-muted-foreground">Under evaluation</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Approved</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-approved">{approvedCount}</div>
            <p className="text-xs text-muted-foreground">Signed off</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Certification Records</CardTitle>
          <CardDescription>Track and manage compliance certifications</CardDescription>
        </CardHeader>
        <CardContent>
          {certifications.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reviewed By</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {certifications.map((cert) => (
                  <TableRow key={cert.id}>
                    <TableCell className="font-medium">{cert.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{cert.certificationType}</Badge>
                    </TableCell>
                    <TableCell>{getStatusBadge(cert.status)}</TableCell>
                    <TableCell>{cert.reviewedBy || "-"}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {new Date(cert.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {canEdit && cert.status === "pending" && (
                          <Button 
                            size="sm" 
                            variant="outline"
                            onClick={() => updateMutation.mutate({ id: cert.id, updates: { status: "in_review" } })}
                            data-testid={`button-review-${cert.id}`}
                          >
                            Start Review
                          </Button>
                        )}
                        {canEdit && cert.status === "in_review" && (
                          <>
                            <Button 
                              size="sm" 
                              variant="default"
                              onClick={() => updateMutation.mutate({ 
                                id: cert.id, 
                                updates: { status: "approved", approvedBy: "Admin", approvedAt: new Date() } 
                              })}
                              data-testid={`button-approve-${cert.id}`}
                            >
                              <CheckCircle className="h-4 w-4 mr-1" />
                              Approve
                            </Button>
                            <Button 
                              size="sm" 
                              variant="destructive"
                              onClick={() => updateMutation.mutate({ id: cert.id, updates: { status: "rejected" } })}
                              data-testid={`button-reject-${cert.id}`}
                            >
                              <XCircle className="h-4 w-4 mr-1" />
                              Reject
                            </Button>
                          </>
                        )}
                        {canDelete && (
                          <Button 
                            size="icon" 
                            variant="ghost"
                            onClick={() => deleteMutation.mutate(cert.id)}
                            data-testid={`button-delete-${cert.id}`}
                          >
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
              <Shield className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No certifications yet</p>
              <p className="text-sm mb-4">Create certifications to track compliance sign-offs</p>
              {canEdit && (
                <Button onClick={() => setIsDialogOpen(true)} data-testid="button-empty-create-cert">
                  <Plus className="mr-2 h-4 w-4" />
                  Create Your First Certification
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
