import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
  Stamp, 
  Search, 
  Plus, 
  CheckCircle,
  XCircle,
  Clock,
  User,
  Calendar,
  FileText,
  Signature,
  AlertCircle,
  Mail,
  Download,
  Eye
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ChecklistItem } from "@shared/schema";
import { csvField } from "@shared/csv";

interface ApprovalRequest {
  id: string;
  title: string;
  description: string;
  phase: string;
  dashboards: string[];
  requestedBy: string;
  requestedAt: string;
  dueDate: string;
  approvers: Approver[];
  status: "pending" | "approved" | "rejected" | "expired";
  attachments: string[];
}

interface Approver {
  id: string;
  name: string;
  email: string;
  role: string;
  status: "pending" | "approved" | "rejected";
  signedAt: string | null;
  comments: string | null;
}

const demoApprovalRequests: ApprovalRequest[] = [
  {
    id: "1",
    title: "Wave 1 Production Deployment",
    description: "Approval required for deploying Wave 1 dashboards (Patient Census, ED Wait Times, Revenue Cycle) to production Power BI workspace.",
    phase: "Deployment",
    dashboards: ["Patient Census Dashboard", "ED Wait Times Monitor", "Revenue Cycle Analytics"],
    requestedBy: "Sarah Chen",
    requestedAt: "2024-01-25T10:00:00Z",
    dueDate: "2024-01-30T17:00:00Z",
    attachments: ["UAT_Report_Wave1.pdf", "Data_Reconciliation_Report.xlsx"],
    status: "pending",
    approvers: [
      { id: "a1", name: "Dr. James Wilson", email: "james.wilson@hospital.org", role: "Chief Medical Officer", status: "approved", signedAt: "2024-01-26T14:30:00Z", comments: "Approved - data quality verified" },
      { id: "a2", name: "Emily Thompson", email: "emily.t@hospital.org", role: "Director of Analytics", status: "pending", signedAt: null, comments: null },
      { id: "a3", name: "Michael Rodriguez", email: "m.rodriguez@hospital.org", role: "IT Security Lead", status: "pending", signedAt: null, comments: null }
    ]
  },
  {
    id: "2",
    title: "Quality Metrics UAT Completion",
    description: "Sign-off on User Acceptance Testing for Quality Metrics Dashboard conversion. All test cases passed with 98% accuracy.",
    phase: "Testing",
    dashboards: ["Quality Metrics Dashboard"],
    requestedBy: "David Kim",
    requestedAt: "2024-01-24T09:00:00Z",
    dueDate: "2024-01-28T17:00:00Z",
    attachments: ["UAT_TestCases.xlsx", "Screenshot_Comparison.pdf"],
    status: "approved",
    approvers: [
      { id: "a4", name: "Jennifer Walsh", email: "j.walsh@hospital.org", role: "Quality Director", status: "approved", signedAt: "2024-01-25T11:00:00Z", comments: "All quality metrics validated" },
      { id: "a5", name: "Robert Chen", email: "r.chen@hospital.org", role: "Data Governance Lead", status: "approved", signedAt: "2024-01-25T15:30:00Z", comments: "Data lineage confirmed" }
    ]
  },
  {
    id: "3",
    title: "Lab Results Data Migration",
    description: "Approval to proceed with Lab Results Dashboard migration. Includes PHI data requiring compliance verification.",
    phase: "Migration",
    dashboards: ["Lab Results Dashboard", "Blood Bank Inventory"],
    requestedBy: "Sarah Chen",
    requestedAt: "2024-01-23T14:00:00Z",
    dueDate: "2024-01-27T17:00:00Z",
    attachments: ["Compliance_Checklist.pdf", "PHI_Handling_Plan.docx"],
    status: "rejected",
    approvers: [
      { id: "a6", name: "Dr. Lisa Park", email: "l.park@hospital.org", role: "Chief Privacy Officer", status: "rejected", signedAt: "2024-01-24T10:00:00Z", comments: "Need updated BAA with Microsoft" },
      { id: "a7", name: "Mark Stevens", email: "m.stevens@hospital.org", role: "Lab Director", status: "pending", signedAt: null, comments: null }
    ]
  },
  {
    id: "4",
    title: "Finance Dashboard Go-Live",
    description: "Final approval for Claims Processing and Supply Chain dashboards production deployment.",
    phase: "Go-Live",
    dashboards: ["Claims Processing Status", "Supply Chain Analytics"],
    requestedBy: "Emily Thompson",
    requestedAt: "2024-01-28T08:00:00Z",
    dueDate: "2024-02-01T17:00:00Z",
    attachments: ["Finance_Reconciliation.xlsx", "Stakeholder_Training_Complete.pdf"],
    status: "pending",
    approvers: [
      { id: "a8", name: "Thomas Brown", email: "t.brown@hospital.org", role: "CFO", status: "pending", signedAt: null, comments: null },
      { id: "a9", name: "Amanda Lee", email: "a.lee@hospital.org", role: "Controller", status: "pending", signedAt: null, comments: null }
    ]
  }
];

const statusColors = {
  pending: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  approved: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  rejected: "bg-red-500/10 text-red-700 dark:text-red-400",
  expired: "bg-gray-500/10 text-gray-700 dark:text-gray-400"
};

const statusIcons = {
  pending: Clock,
  approved: CheckCircle,
  rejected: XCircle,
  expired: AlertCircle
};

export default function StakeholderSignoff() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedRequest, setSelectedRequest] = useState<ApprovalRequest | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);

  const { data: apiChecklistItems, isLoading: isLoadingChecklist } = useQuery<ChecklistItem[]>({
    queryKey: ["/api/checklist-items"],
  });

  const mappedApiRequests: ApprovalRequest[] = (apiChecklistItems) ? apiChecklistItems.map((item: ChecklistItem) => ({
    id: item.id,
    title: item.title,
    description: item.description ?? "",
    phase: item.phaseId ?? "Migration",
    dashboards: [],
    requestedBy: item.department ?? "Migration Team",
    requestedAt: (item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt)).toISOString(),
    dueDate: (item.dueDate ? (item.dueDate instanceof Date ? item.dueDate : new Date(item.dueDate)) : (item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt))).toISOString(),
    approvers: [],
    status: (item.isCompleted ? "approved" : "pending") as "pending" | "approved" | "rejected" | "expired",
    attachments: [],
  })) : [];

  const requests = isDemoMode ? demoApprovalRequests : mappedApiRequests;

  const filteredRequests = requests.filter((request) => {
    const matchesSearch = 
      request.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      request.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === "all" || request.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const pendingCount = requests.filter(r => r.status === "pending").length;
  const approvedCount = requests.filter(r => r.status === "approved").length;
  const awaitingMyAction = requests.filter(r => 
    r.status === "pending" && 
    r.approvers.some(a => a.status === "pending")
  ).length;

  const getApprovalProgress = (request: ApprovalRequest) => {
    const approved = request.approvers.filter(a => a.status === "approved").length;
    return Math.round((approved / request.approvers.length) * 100);
  };

  const handleExportAudit = () => {
    const headers = ["Request", "Phase", "Status", "Requested By", "Due Date", "Approvers", "Signed At"];
    const rows = requests.flatMap(r => 
      r.approvers.map(a => [
        r.title,
        r.phase,
        r.status,
        r.requestedBy,
        new Date(r.dueDate).toLocaleDateString(),
        `${a.name} (${a.role})`,
        a.signedAt ? new Date(a.signedAt).toLocaleString() : "Pending"
      ])
    );
    const csvContent = [headers.join(","), ...rows.map(row => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `approval-audit-trail-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Stamp className="h-8 w-8 text-primary" />
            Stakeholder Sign-off Workflow
          </h1>
          <p className="text-muted-foreground mt-1">
            Manage approval gates and digital signatures for migration phases
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleExportAudit} data-testid="button-export-audit">
            <Download className="h-4 w-4 mr-2" />
            Export Audit Trail
          </Button>
          <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
            <DialogTrigger asChild>
              <Button data-testid="button-create-request">
                <Plus className="h-4 w-4 mr-2" />
                New Approval Request
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Create Approval Request</DialogTitle>
                <DialogDescription>
                  Request stakeholder sign-off for a migration milestone
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>Title</Label>
                  <Input placeholder="e.g., Wave 2 Production Deployment" data-testid="input-request-title" />
                </div>
                <div className="space-y-2">
                  <Label>Phase</Label>
                  <Select>
                    <SelectTrigger data-testid="select-phase">
                      <SelectValue placeholder="Select phase" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="assessment">Assessment</SelectItem>
                      <SelectItem value="testing">Testing</SelectItem>
                      <SelectItem value="migration">Migration</SelectItem>
                      <SelectItem value="deployment">Deployment</SelectItem>
                      <SelectItem value="go-live">Go-Live</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Description</Label>
                  <Textarea placeholder="Describe what needs approval..." data-testid="input-description" />
                </div>
                <div className="space-y-2">
                  <Label>Due Date</Label>
                  <Input type="date" data-testid="input-due-date" />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
                <Button onClick={() => setCreateDialogOpen(false)} data-testid="button-submit-request">
                  <Mail className="h-4 w-4 mr-2" />
                  Send for Approval
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 rounded-lg">
                <Clock className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Pending Approval</p>
                <p className="text-2xl font-bold text-amber-600">{pendingCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Approved</p>
                <p className="text-2xl font-bold text-emerald-600">{approvedCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Signature className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Awaiting My Action</p>
                <p className="text-2xl font-bold text-blue-600">{awaitingMyAction}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <FileText className="h-5 w-5 text-purple-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Requests</p>
                <p className="text-2xl font-bold">{requests.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <CardTitle className="text-lg">Approval Requests</CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search requests..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-requests"
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-32" data-testid="select-status-filter">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {isLoadingChecklist && !isDemoMode ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Clock className="h-10 w-10 text-muted-foreground mb-3 animate-pulse" />
                <p className="text-muted-foreground">Loading approval requests...</p>
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center" data-testid="empty-approval-requests">
                <Stamp className="h-10 w-10 text-muted-foreground mb-3" />
                <p className="text-muted-foreground font-medium">
                  {requests.length === 0 ? "No approval requests yet" : "No requests match your filters"}
                </p>
                <p className="text-sm text-muted-foreground">
                  {requests.length === 0
                    ? "Sign-off requests created from migration checklist items will appear here."
                    : "Try adjusting your search or status filter."}
                </p>
              </div>
            ) : (
              filteredRequests.map((request) => {
              const StatusIcon = statusIcons[request.status];
              const progress = getApprovalProgress(request);
              const approvedCount = request.approvers.filter(a => a.status === "approved").length;
              
              return (
                <div 
                  key={request.id} 
                  className="p-4 border rounded-lg hover-elevate"
                  data-testid={`card-request-${request.id}`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-medium">{request.title}</h3>
                        <Badge className={statusColors[request.status]}>
                          <StatusIcon className="h-3 w-3 mr-1" />
                          {request.status}
                        </Badge>
                        <Badge variant="outline">{request.phase}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">{request.description}</p>
                      
                      <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <User className="h-3 w-3" />
                          {request.requestedBy}
                        </span>
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          Due: {new Date(request.dueDate).toLocaleDateString()}
                        </span>
                        <span className="flex items-center gap-1">
                          <FileText className="h-3 w-3" />
                          {request.attachments.length} attachments
                        </span>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-sm text-muted-foreground">
                            Approvals: {approvedCount}/{request.approvers.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {request.approvers.map((approver) => (
                            <Badge 
                              key={approver.id}
                              className={statusColors[approver.status]}
                              variant="outline"
                            >
                              {approver.status === "approved" && <CheckCircle className="h-3 w-3 mr-1" />}
                              {approver.status === "rejected" && <XCircle className="h-3 w-3 mr-1" />}
                              {approver.status === "pending" && <Clock className="h-3 w-3 mr-1" />}
                              {approver.name}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Button 
                        variant="outline" 
                        size="sm"
                        onClick={() => setSelectedRequest(request)}
                        data-testid={`button-view-${request.id}`}
                      >
                        <Eye className="h-4 w-4 mr-1" />
                        View Details
                      </Button>
                      {request.status === "pending" && (
                        <Button size="sm" data-testid={`button-sign-${request.id}`}>
                          <Signature className="h-4 w-4 mr-1" />
                          Sign
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
              })
            )}
          </div>
        </CardContent>
      </Card>

      {selectedRequest && (
        <Dialog open={!!selectedRequest} onOpenChange={() => setSelectedRequest(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{selectedRequest.title}</DialogTitle>
              <DialogDescription>{selectedRequest.description}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <h4 className="font-medium mb-2">Dashboards</h4>
                <div className="flex flex-wrap gap-2">
                  {selectedRequest.dashboards.map((dashboard) => (
                    <Badge key={dashboard} variant="secondary">{dashboard}</Badge>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-medium mb-2">Approval Chain</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Approver</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Signed At</TableHead>
                      <TableHead>Comments</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedRequest.approvers.map((approver) => (
                      <TableRow key={approver.id}>
                        <TableCell className="font-medium">{approver.name}</TableCell>
                        <TableCell className="text-muted-foreground">{approver.role}</TableCell>
                        <TableCell>
                          <Badge className={statusColors[approver.status]}>
                            {approver.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {approver.signedAt ? new Date(approver.signedAt).toLocaleString() : "-"}
                        </TableCell>
                        <TableCell className="text-sm">{approver.comments || "-"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div>
                <h4 className="font-medium mb-2">Attachments</h4>
                <div className="space-y-2">
                  {selectedRequest.attachments.map((file) => (
                    <div key={file} className="flex items-center gap-2 p-2 border rounded-lg">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm">{file}</span>
                      <Button variant="ghost" size="sm" className="ml-auto">
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSelectedRequest(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
