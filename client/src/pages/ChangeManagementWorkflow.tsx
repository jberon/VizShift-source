import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  GitPullRequest,
  Search,
  Plus,
  Building2,
  Users,
  AlertTriangle,
  CheckCircle,
  Clock,
  XCircle,
  ArrowRight,
  MessageSquare,
  Mail,
  FileText,
  GraduationCap,
  Target,
  ThumbsUp,
  ThumbsDown,
  ChevronRight,
  Send,
  HelpCircle,
  Megaphone,
  ArrowUpRight,
  Shield,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface ChangeRequest {
  id: string;
  title: string;
  requester: string;
  type: "technical" | "process" | "organizational" | "infrastructure";
  priority: "critical" | "high" | "medium" | "low";
  status: "draft" | "submitted" | "review" | "approved" | "implemented";
  impact: "high" | "medium" | "low";
  description: string;
  createdAt: string;
  updatedAt: string;
  department: string;
}

interface DepartmentImpact {
  id: string;
  name: string;
  userCount: number;
  impactLevel: "high" | "medium" | "low";
  trainingNeeds: string[];
  communicationRequirements: string[];
  riskLevel: "high" | "medium" | "low";
}

interface ApprovalStep {
  id: string;
  requestId: string;
  approver: string;
  role: string;
  status: "pending" | "approved" | "rejected";
  comments: string;
  timestamp: string;
}

interface ApprovalHistory {
  id: string;
  requestId: string;
  requestTitle: string;
  action: "approved" | "rejected" | "escalated";
  actor: string;
  reason: string;
  timestamp: string;
}

interface CommunicationTemplate {
  id: string;
  name: string;
  phase: "pre-change" | "during-change" | "post-change";
  audience: string;
  channel: string;
  content: string;
}

interface FAQ {
  id: string;
  question: string;
  answer: string;
  category: string;
}

const changeRequests: ChangeRequest[] = [
  { id: "CR-001", title: "Power BI Gateway Migration", requester: "Michael Roberts", type: "infrastructure", priority: "critical", status: "review", impact: "high", description: "Migrate on-premises data gateway to Power BI Premium capacity", createdAt: "2026-01-25", updatedAt: "2026-01-28", department: "IT" },
  { id: "CR-002", title: "Report Naming Convention Update", requester: "Jennifer Walsh", type: "process", priority: "medium", status: "approved", impact: "medium", description: "Standardize report naming across all departments", createdAt: "2026-01-20", updatedAt: "2026-01-27", department: "Analytics" },
  { id: "CR-003", title: "Security Role Restructuring", requester: "Dr. Sarah Chen", type: "organizational", priority: "high", status: "submitted", impact: "high", description: "Restructure security roles to align with Power BI RLS requirements", createdAt: "2026-01-26", updatedAt: "2026-01-28", department: "Clinical" },
  { id: "CR-004", title: "DAX Calculation Standardization", requester: "David Kim", type: "technical", priority: "high", status: "implemented", impact: "medium", description: "Implement standardized DAX patterns for time intelligence", createdAt: "2026-01-15", updatedAt: "2026-01-24", department: "Finance" },
  { id: "CR-005", title: "Dashboard Retirement Plan", requester: "Patricia Moore", type: "process", priority: "low", status: "draft", impact: "low", description: "Retire legacy Qlik dashboards after migration validation", createdAt: "2026-01-28", updatedAt: "2026-01-28", department: "Operations" },
  { id: "CR-006", title: "Data Refresh Schedule Change", requester: "James Wilson", type: "infrastructure", priority: "medium", status: "review", impact: "medium", description: "Update data refresh schedules to align with new ETL processes", createdAt: "2026-01-22", updatedAt: "2026-01-28", department: "IT" },
];

const departmentImpacts: DepartmentImpact[] = [
  { id: "d1", name: "Clinical Operations", userCount: 180, impactLevel: "high", trainingNeeds: ["Power BI Desktop", "DAX Basics", "Healthcare Analytics"], communicationRequirements: ["Weekly updates", "Training sessions", "1:1 support"], riskLevel: "high" },
  { id: "d2", name: "Finance", userCount: 72, impactLevel: "high", trainingNeeds: ["Power BI Desktop", "Financial Modeling", "Budget Dashboards"], communicationRequirements: ["Bi-weekly updates", "Hands-on workshops"], riskLevel: "medium" },
  { id: "d3", name: "Human Resources", userCount: 28, impactLevel: "medium", trainingNeeds: ["Power BI Service", "Self-Service Analytics"], communicationRequirements: ["Monthly updates", "FAQ documentation"], riskLevel: "low" },
  { id: "d4", name: "IT Operations", userCount: 28, impactLevel: "low", trainingNeeds: ["Power BI Administration", "Gateway Management"], communicationRequirements: ["Technical documentation", "Slack channel"], riskLevel: "low" },
  { id: "d5", name: "Quality Assurance", userCount: 38, impactLevel: "high", trainingNeeds: ["Power BI Desktop", "Quality Metrics", "Statistical Analysis"], communicationRequirements: ["Weekly updates", "Validation workshops"], riskLevel: "medium" },
  { id: "d6", name: "Executive Leadership", userCount: 12, impactLevel: "medium", trainingNeeds: ["Power BI Mobile", "Executive Dashboards"], communicationRequirements: ["Executive briefings", "Demo sessions"], riskLevel: "low" },
];

const approvalSteps: ApprovalStep[] = [
  { id: "a1", requestId: "CR-001", approver: "David Kim", role: "Technical Lead", status: "approved", comments: "Technical assessment complete. Ready for infrastructure review.", timestamp: "2026-01-27T10:30:00" },
  { id: "a2", requestId: "CR-001", approver: "James Wilson", role: "Infrastructure Manager", status: "pending", comments: "", timestamp: "" },
  { id: "a3", requestId: "CR-001", approver: "Dr. Sarah Chen", role: "Change Advisory Board", status: "pending", comments: "", timestamp: "" },
  { id: "a4", requestId: "CR-003", approver: "Michael Roberts", role: "BI Lead", status: "pending", comments: "", timestamp: "" },
  { id: "a5", requestId: "CR-003", approver: "Patricia Moore", role: "Product Owner", status: "pending", comments: "", timestamp: "" },
  { id: "a6", requestId: "CR-006", approver: "Jennifer Walsh", role: "Data Analyst Lead", status: "approved", comments: "Schedule changes validated against reporting requirements.", timestamp: "2026-01-28T09:15:00" },
  { id: "a7", requestId: "CR-006", approver: "James Wilson", role: "Infrastructure Manager", status: "pending", comments: "", timestamp: "" },
];

const approvalHistory: ApprovalHistory[] = [
  { id: "h1", requestId: "CR-002", requestTitle: "Report Naming Convention Update", action: "approved", actor: "Patricia Moore", reason: "Naming convention aligns with enterprise standards", timestamp: "2026-01-27T14:00:00" },
  { id: "h2", requestId: "CR-004", requestTitle: "DAX Calculation Standardization", action: "approved", actor: "Dr. Sarah Chen", reason: "Approved after successful pilot in Finance department", timestamp: "2026-01-24T11:30:00" },
  { id: "h3", requestId: "CR-004", requestTitle: "DAX Calculation Standardization", action: "approved", actor: "Michael Roberts", reason: "Technical review passed. DAX patterns validated.", timestamp: "2026-01-23T16:45:00" },
  { id: "h4", requestId: "CR-001", requestTitle: "Power BI Gateway Migration", action: "approved", actor: "David Kim", reason: "Technical assessment complete. Ready for next stage.", timestamp: "2026-01-27T10:30:00" },
  { id: "h5", requestId: "CR-006", requestTitle: "Data Refresh Schedule Change", action: "approved", actor: "Jennifer Walsh", reason: "Schedule changes validated.", timestamp: "2026-01-28T09:15:00" },
];

const communicationTemplates: CommunicationTemplate[] = [
  { id: "t1", name: "Change Announcement", phase: "pre-change", audience: "All Affected Users", channel: "Email", content: "Subject: Upcoming Change Notification - [Change Title]\n\nDear Team,\n\nWe are writing to inform you about an upcoming change that will affect your daily work...\n\nWhat is changing:\n[Description]\n\nWhen:\n[Date/Time]\n\nWhat you need to do:\n[Actions]\n\nQuestions?\nContact [Support Email]" },
  { id: "t2", name: "Training Invitation", phase: "pre-change", audience: "Power Users", channel: "Email + Calendar", content: "Subject: Training Session - [Topic]\n\nYou have been identified as a key user for the upcoming migration...\n\nSession Details:\nDate: [Date]\nTime: [Time]\nLocation: [Virtual/In-Person]\n\nPlease confirm your attendance by [RSVP Date]." },
  { id: "t3", name: "Go-Live Notification", phase: "during-change", audience: "All Users", channel: "Email + Slack", content: "Subject: Go-Live Today - [Change Title]\n\nThe change is being implemented today...\n\nExpected completion: [Time]\n\nDuring this time:\n- [Impact 1]\n- [Impact 2]\n\nSupport hotline: [Number]" },
  { id: "t4", name: "Post-Implementation Survey", phase: "post-change", audience: "All Affected Users", channel: "Email", content: "Subject: Your Feedback Needed\n\nThe change has been implemented. Please take 5 minutes to share your experience...\n\n[Survey Link]\n\nYour feedback helps us improve future changes." },
];

const faqs: FAQ[] = [
  { id: "f1", question: "When will the migration be complete?", answer: "The migration is scheduled to complete by Q2 2026. Each department will have specific cutover dates communicated in advance.", category: "Timeline" },
  { id: "f2", question: "Will my reports look the same in Power BI?", answer: "Power BI visualizations may look slightly different, but functionality will be equivalent or enhanced. Training will cover the new interface.", category: "Technical" },
  { id: "f3", question: "What happens to my Qlik bookmarks?", answer: "Bookmarks will be manually recreated in Power BI. Our team will assist with migrating your most-used views.", category: "Technical" },
  { id: "f4", question: "How do I get help during the transition?", answer: "Multiple support channels are available: Help desk (ext. 5555), dedicated Slack channel (#migration-support), and weekly office hours.", category: "Support" },
  { id: "f5", question: "Will there be any downtime?", answer: "Brief downtime (2-4 hours) may occur during cutover weekends. All critical reports will have backup access during this period.", category: "Operations" },
];

function getStatusBadge(status: ChangeRequest["status"]) {
  switch (status) {
    case "draft":
      return <Badge variant="secondary" className="bg-gray-500/10 text-gray-600"><FileText className="h-3 w-3 mr-1" />Draft</Badge>;
    case "submitted":
      return <Badge className="bg-blue-500/10 text-blue-500"><Send className="h-3 w-3 mr-1" />Submitted</Badge>;
    case "review":
      return <Badge className="bg-yellow-500/10 text-yellow-600"><Clock className="h-3 w-3 mr-1" />In Review</Badge>;
    case "approved":
      return <Badge className="bg-green-500/10 text-green-600"><CheckCircle className="h-3 w-3 mr-1" />Approved</Badge>;
    case "implemented":
      return <Badge className="bg-purple-500/10 text-purple-600"><CheckCircle className="h-3 w-3 mr-1" />Implemented</Badge>;
  }
}

function getPriorityBadge(priority: ChangeRequest["priority"]) {
  switch (priority) {
    case "critical":
      return <Badge variant="destructive">Critical</Badge>;
    case "high":
      return <Badge className="bg-orange-500/10 text-orange-600">High</Badge>;
    case "medium":
      return <Badge className="bg-blue-500/10 text-blue-500">Medium</Badge>;
    case "low":
      return <Badge variant="secondary">Low</Badge>;
  }
}

function getImpactBadge(impact: "high" | "medium" | "low") {
  switch (impact) {
    case "high":
      return <Badge variant="destructive">High Impact</Badge>;
    case "medium":
      return <Badge className="bg-yellow-500/10 text-yellow-600">Medium Impact</Badge>;
    case "low":
      return <Badge variant="secondary">Low Impact</Badge>;
  }
}

function getTypeBadge(type: ChangeRequest["type"]) {
  switch (type) {
    case "technical":
      return <Badge className="bg-blue-500/10 text-blue-500">Technical</Badge>;
    case "process":
      return <Badge className="bg-purple-500/10 text-purple-600">Process</Badge>;
    case "organizational":
      return <Badge className="bg-green-500/10 text-green-600">Organizational</Badge>;
    case "infrastructure":
      return <Badge className="bg-orange-500/10 text-orange-600">Infrastructure</Badge>;
  }
}

function getApprovalStatusBadge(status: ApprovalStep["status"]) {
  switch (status) {
    case "pending":
      return <Badge variant="secondary"><Clock className="h-3 w-3 mr-1" />Pending</Badge>;
    case "approved":
      return <Badge className="bg-green-500/10 text-green-600"><CheckCircle className="h-3 w-3 mr-1" />Approved</Badge>;
    case "rejected":
      return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />Rejected</Badge>;
  }
}

function formatDate(dateString: string) {
  if (!dateString) return "-";
  const date = new Date(dateString);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function ChangeManagementWorkflow() {
  const { isDemoMode } = useDemoMode();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [isNewRequestOpen, setIsNewRequestOpen] = useState(false);

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <GitPullRequest className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see the Change Management Workflow with sample change requests, approvals, and communication plans.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const filteredRequests = changeRequests.filter((request) => {
    const matchesSearch = request.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      request.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      request.id.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || request.status === statusFilter;
    const matchesPriority = priorityFilter === "all" || request.priority === priorityFilter;
    const matchesType = typeFilter === "all" || request.type === typeFilter;
    return matchesSearch && matchesStatus && matchesPriority && matchesType;
  });

  const draftCount = changeRequests.filter(r => r.status === "draft").length;
  const submittedCount = changeRequests.filter(r => r.status === "submitted").length;
  const reviewCount = changeRequests.filter(r => r.status === "review").length;
  const approvedCount = changeRequests.filter(r => r.status === "approved").length;
  const implementedCount = changeRequests.filter(r => r.status === "implemented").length;

  const pendingApprovals = approvalSteps.filter(a => a.status === "pending");

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <GitPullRequest className="h-6 w-6 text-blue-500" />
            Change Management Workflow
          </h1>
          <p className="text-muted-foreground">
            Manage organizational changes during migration with structured approvals and communication
          </p>
        </div>
        <Dialog open={isNewRequestOpen} onOpenChange={setIsNewRequestOpen}>
          <DialogTrigger asChild>
            <Button className="bg-blue-500 hover:bg-blue-600" data-testid="button-new-request">
              <Plus className="h-4 w-4 mr-2" />
              New Change Request
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Create Change Request</DialogTitle>
              <DialogDescription>
                Submit a new change request for review and approval
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="title">Title</Label>
                <Input id="title" placeholder="Enter change request title" data-testid="input-request-title" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="type">Type</Label>
                  <Select>
                    <SelectTrigger data-testid="select-request-type">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="technical">Technical</SelectItem>
                      <SelectItem value="process">Process</SelectItem>
                      <SelectItem value="organizational">Organizational</SelectItem>
                      <SelectItem value="infrastructure">Infrastructure</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="priority">Priority</Label>
                  <Select>
                    <SelectTrigger data-testid="select-request-priority">
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="critical">Critical</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="impact">Impact Level</Label>
                  <Select>
                    <SelectTrigger data-testid="select-request-impact">
                      <SelectValue placeholder="Select impact" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="department">Department</Label>
                  <Select>
                    <SelectTrigger data-testid="select-request-department">
                      <SelectValue placeholder="Select department" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="clinical">Clinical Operations</SelectItem>
                      <SelectItem value="finance">Finance</SelectItem>
                      <SelectItem value="hr">Human Resources</SelectItem>
                      <SelectItem value="it">IT Operations</SelectItem>
                      <SelectItem value="qa">Quality Assurance</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="description">Description</Label>
                <Textarea 
                  id="description" 
                  placeholder="Describe the change and its objectives" 
                  className="min-h-[100px]"
                  data-testid="input-request-description"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsNewRequestOpen(false)} data-testid="button-cancel-request">
                Cancel
              </Button>
              <Button className="bg-blue-500 hover:bg-blue-600" onClick={() => setIsNewRequestOpen(false)} data-testid="button-submit-request">
                Submit Request
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-5 gap-4">
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-draft">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground">Draft</p>
                <p className="text-2xl font-bold text-blue-500">{draftCount}</p>
              </div>
              <FileText className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-submitted">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground">Submitted</p>
                <p className="text-2xl font-bold text-blue-500">{submittedCount}</p>
              </div>
              <Send className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-review">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground">In Review</p>
                <p className="text-2xl font-bold text-blue-500">{reviewCount}</p>
              </div>
              <Clock className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-approved">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground">Approved</p>
                <p className="text-2xl font-bold text-blue-500">{approvedCount}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-implemented">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm text-muted-foreground">Implemented</p>
                <p className="text-2xl font-bold text-blue-500">{implementedCount}</p>
              </div>
              <Target className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="bg-blue-500/5 border-blue-500/20">
        <CardContent className="py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Status Workflow:</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Badge variant="secondary" className="bg-gray-500/10">Draft</Badge>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <Badge className="bg-blue-500/10 text-blue-500">Submitted</Badge>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <Badge className="bg-yellow-500/10 text-yellow-600">Review</Badge>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <Badge className="bg-green-500/10 text-green-600">Approved</Badge>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <Badge className="bg-purple-500/10 text-purple-600">Implemented</Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="requests" className="space-y-4">
        <TabsList>
          <TabsTrigger value="requests" data-testid="tab-requests">
            <GitPullRequest className="h-4 w-4 mr-2" />
            Change Requests
          </TabsTrigger>
          <TabsTrigger value="impact" data-testid="tab-impact">
            <AlertTriangle className="h-4 w-4 mr-2" />
            Impact Assessment
          </TabsTrigger>
          <TabsTrigger value="approvals" data-testid="tab-approvals">
            <Shield className="h-4 w-4 mr-2" />
            Approval Workflow
          </TabsTrigger>
          <TabsTrigger value="communication" data-testid="tab-communication">
            <Megaphone className="h-4 w-4 mr-2" />
            Communication Plan
          </TabsTrigger>
        </TabsList>

        <TabsContent value="requests" className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search change requests..."
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="input-search-requests"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[150px]" data-testid="select-filter-status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="submitted">Submitted</SelectItem>
                <SelectItem value="review">In Review</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="implemented">Implemented</SelectItem>
              </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-[150px]" data-testid="select-filter-priority">
                <SelectValue placeholder="Priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priorities</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-[150px]" data-testid="select-filter-type">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="technical">Technical</SelectItem>
                <SelectItem value="process">Process</SelectItem>
                <SelectItem value="organizational">Organizational</SelectItem>
                <SelectItem value="infrastructure">Infrastructure</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Change Requests</CardTitle>
              <CardDescription>{filteredRequests.length} requests found</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead>Requester</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Priority</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Impact</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRequests.map((request) => (
                      <TableRow key={request.id} data-testid={`row-request-${request.id}`}>
                        <TableCell className="font-mono text-sm">{request.id}</TableCell>
                        <TableCell>
                          <div>
                            <p className="font-medium">{request.title}</p>
                            <p className="text-xs text-muted-foreground">{request.department}</p>
                          </div>
                        </TableCell>
                        <TableCell>{request.requester}</TableCell>
                        <TableCell>{getTypeBadge(request.type)}</TableCell>
                        <TableCell>{getPriorityBadge(request.priority)}</TableCell>
                        <TableCell>{getStatusBadge(request.status)}</TableCell>
                        <TableCell>{getImpactBadge(request.impact)}</TableCell>
                        <TableCell>
                          <Button variant="ghost" size="sm" data-testid={`button-view-request-${request.id}`}>
                            View
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="impact" className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <Card className="bg-red-500/10 border-red-500/20" data-testid="card-high-impact">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">High Impact Departments</p>
                    <p className="text-2xl font-bold text-red-500">{departmentImpacts.filter(d => d.impactLevel === "high").length}</p>
                  </div>
                  <AlertTriangle className="h-8 w-8 text-red-500" />
                </div>
              </CardContent>
            </Card>
            <Card className="bg-yellow-500/10 border-yellow-500/20" data-testid="card-medium-impact">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Medium Impact</p>
                    <p className="text-2xl font-bold text-yellow-600">{departmentImpacts.filter(d => d.impactLevel === "medium").length}</p>
                  </div>
                  <Users className="h-8 w-8 text-yellow-600" />
                </div>
              </CardContent>
            </Card>
            <Card className="bg-green-500/10 border-green-500/20" data-testid="card-low-impact">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Low Impact</p>
                    <p className="text-2xl font-bold text-green-600">{departmentImpacts.filter(d => d.impactLevel === "low").length}</p>
                  </div>
                  <CheckCircle className="h-8 w-8 text-green-600" />
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Department Impact Matrix</CardTitle>
              <CardDescription>User impact levels, training needs, and communication requirements by department</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Department</TableHead>
                      <TableHead>Users</TableHead>
                      <TableHead>Impact Level</TableHead>
                      <TableHead>Training Needs</TableHead>
                      <TableHead>Communication</TableHead>
                      <TableHead>Risk</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {departmentImpacts.map((dept) => (
                      <TableRow key={dept.id} data-testid={`row-impact-${dept.id}`}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Building2 className="h-4 w-4 text-muted-foreground" />
                            <span className="font-medium">{dept.name}</span>
                          </div>
                        </TableCell>
                        <TableCell>{dept.userCount}</TableCell>
                        <TableCell>{getImpactBadge(dept.impactLevel)}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {dept.trainingNeeds.slice(0, 2).map((need, i) => (
                              <Badge key={i} variant="secondary" className="text-xs">
                                <GraduationCap className="h-3 w-3 mr-1" />
                                {need}
                              </Badge>
                            ))}
                            {dept.trainingNeeds.length > 2 && (
                              <Badge variant="secondary" className="text-xs">+{dept.trainingNeeds.length - 2}</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {dept.communicationRequirements.slice(0, 2).map((req, i) => (
                              <Badge key={i} variant="outline" className="text-xs">
                                <Mail className="h-3 w-3 mr-1" />
                                {req}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={dept.riskLevel === "high" ? "destructive" : dept.riskLevel === "medium" ? "default" : "secondary"}
                          >
                            {dept.riskLevel.charAt(0).toUpperCase() + dept.riskLevel.slice(1)}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="approvals" className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-blue-500" />
                  Pending Approvals
                </CardTitle>
                <CardDescription>{pendingApprovals.length} approvals awaiting action</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <div className="space-y-3">
                    {pendingApprovals.map((approval) => {
                      const request = changeRequests.find(r => r.id === approval.requestId);
                      return (
                        <Card key={approval.id} className="bg-muted/50" data-testid={`card-pending-approval-${approval.id}`}>
                          <CardContent className="p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-medium">{request?.title}</p>
                                <p className="text-sm text-muted-foreground">
                                  Awaiting: {approval.approver} ({approval.role})
                                </p>
                                <p className="text-xs text-muted-foreground mt-1">
                                  Request ID: {approval.requestId}
                                </p>
                              </div>
                              <div className="flex gap-2">
                                <Button size="sm" variant="outline" data-testid={`button-reject-${approval.id}`}>
                                  <ThumbsDown className="h-4 w-4" />
                                </Button>
                                <Button size="sm" className="bg-blue-500 hover:bg-blue-600" data-testid={`button-approve-${approval.id}`}>
                                  <ThumbsUp className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-green-500" />
                  Approval History
                </CardTitle>
                <CardDescription>Recent approval decisions</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <div className="space-y-3">
                    {approvalHistory.map((history) => (
                      <div key={history.id} className="flex items-start gap-3 p-3 rounded-lg bg-muted/50" data-testid={`item-history-${history.id}`}>
                        {history.action === "approved" ? (
                          <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        ) : history.action === "rejected" ? (
                          <XCircle className="h-5 w-5 text-red-500 mt-0.5" />
                        ) : (
                          <ArrowUpRight className="h-5 w-5 text-yellow-500 mt-0.5" />
                        )}
                        <div className="flex-1">
                          <p className="font-medium text-sm">{history.requestTitle}</p>
                          <p className="text-xs text-muted-foreground">
                            {history.action.charAt(0).toUpperCase() + history.action.slice(1)} by {history.actor}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">{history.reason}</p>
                          <p className="text-xs text-muted-foreground">{formatDate(history.timestamp)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Approval Chain Visualization</CardTitle>
              <CardDescription>Current approval workflow for CR-001: Power BI Gateway Migration</CardDescription>
            </CardHeader>
            <CardContent>
              {/* flex-wrap: containment guard so longer approver names or
                  narrower shells can't push the chain past the card border (#549). */}
              <div className="flex flex-wrap items-center justify-center gap-4 py-6" data-testid="approval-chain-visualization">
                {approvalSteps.filter(a => a.requestId === "CR-001").map((step, index, arr) => (
                  <div key={step.id} className="flex max-w-full items-center gap-4">
                    <div className="flex min-w-0 flex-col items-center">
                      <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                        step.status === "approved" ? "bg-green-500/20 text-green-600" :
                        step.status === "rejected" ? "bg-red-500/20 text-red-600" :
                        "bg-blue-500/20 text-blue-500"
                      }`}>
                        {step.status === "approved" ? (
                          <CheckCircle className="h-6 w-6" />
                        ) : step.status === "rejected" ? (
                          <XCircle className="h-6 w-6" />
                        ) : (
                          <Clock className="h-6 w-6" />
                        )}
                      </div>
                      {/* Names/roles are data-driven — cap and break so one long
                          token can't widen the chain past the card (#549). */}
                      <p className="mt-2 max-w-[140px] break-words text-center text-sm font-medium">{step.approver}</p>
                      <p className="max-w-[140px] break-words text-center text-xs text-muted-foreground">{step.role}</p>
                      {getApprovalStatusBadge(step.status)}
                    </div>
                    {index < arr.length - 1 && (
                      <ChevronRight className="h-6 w-6 text-muted-foreground" />
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowUpRight className="h-5 w-5 text-yellow-500" />
                Escalation Path
              </CardTitle>
              <CardDescription>Escalation procedures for delayed or disputed approvals</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-muted/50">
                  <p className="font-medium">Level 1: Department Manager</p>
                  <p className="text-sm text-muted-foreground mt-1">Escalate after 3 business days of no response</p>
                </div>
                <div className="p-4 rounded-lg bg-muted/50">
                  <p className="font-medium">Level 2: Change Advisory Board</p>
                  <p className="text-sm text-muted-foreground mt-1">Escalate after 5 business days or for disputed decisions</p>
                </div>
                <div className="p-4 rounded-lg bg-muted/50">
                  <p className="font-medium">Level 3: Executive Sponsor</p>
                  <p className="text-sm text-muted-foreground mt-1">Final escalation for critical blockers</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="communication" className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageSquare className="h-5 w-5 text-blue-500" />
                  Stakeholder Communication Matrix
                </CardTitle>
                <CardDescription>Communication frequency and channels by stakeholder group</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[250px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Stakeholder</TableHead>
                        <TableHead>Frequency</TableHead>
                        <TableHead>Channel</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow data-testid="row-stakeholder-executives">
                        <TableCell>Executive Leadership</TableCell>
                        <TableCell>Weekly</TableCell>
                        <TableCell><Badge variant="outline">Email + Briefing</Badge></TableCell>
                      </TableRow>
                      <TableRow data-testid="row-stakeholder-managers">
                        <TableCell>Department Managers</TableCell>
                        <TableCell>Bi-weekly</TableCell>
                        <TableCell><Badge variant="outline">Email + Teams</Badge></TableCell>
                      </TableRow>
                      <TableRow data-testid="row-stakeholder-powerusers">
                        <TableCell>Power Users</TableCell>
                        <TableCell>Weekly</TableCell>
                        <TableCell><Badge variant="outline">Slack + Training</Badge></TableCell>
                      </TableRow>
                      <TableRow data-testid="row-stakeholder-endusers">
                        <TableCell>End Users</TableCell>
                        <TableCell>Monthly</TableCell>
                        <TableCell><Badge variant="outline">Email + Intranet</Badge></TableCell>
                      </TableRow>
                      <TableRow data-testid="row-stakeholder-it">
                        <TableCell>IT Support</TableCell>
                        <TableCell>Daily</TableCell>
                        <TableCell><Badge variant="outline">Slack + Runbooks</Badge></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-blue-500" />
                  Channel Selection Guide
                </CardTitle>
                <CardDescription>Recommended channels by message type</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <span className="font-medium">Urgent Updates</span>
                    <div className="flex gap-2">
                      <Badge className="bg-blue-500/10 text-blue-500">Slack</Badge>
                      <Badge className="bg-blue-500/10 text-blue-500">SMS</Badge>
                    </div>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <span className="font-medium">Training Invites</span>
                    <div className="flex gap-2">
                      <Badge className="bg-blue-500/10 text-blue-500">Email</Badge>
                      <Badge className="bg-blue-500/10 text-blue-500">Calendar</Badge>
                    </div>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <span className="font-medium">Documentation</span>
                    <div className="flex gap-2">
                      <Badge className="bg-blue-500/10 text-blue-500">Confluence</Badge>
                      <Badge className="bg-blue-500/10 text-blue-500">SharePoint</Badge>
                    </div>
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <span className="font-medium">Feedback Collection</span>
                    <div className="flex gap-2">
                      <Badge className="bg-blue-500/10 text-blue-500">Survey</Badge>
                      <Badge className="bg-blue-500/10 text-blue-500">Forms</Badge>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-blue-500" />
                Message Templates by Phase
              </CardTitle>
              <CardDescription>Pre-built communication templates for each migration phase</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <div className="grid gap-4">
                  {communicationTemplates.map((template) => (
                    <Card key={template.id} className="bg-muted/50" data-testid={`card-template-${template.id}`}>
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <p className="font-medium">{template.name}</p>
                              <Badge className={
                                template.phase === "pre-change" ? "bg-blue-500/10 text-blue-500" :
                                template.phase === "during-change" ? "bg-yellow-500/10 text-yellow-600" :
                                "bg-green-500/10 text-green-600"
                              }>
                                {template.phase.replace("-", " ")}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-4 text-sm text-muted-foreground">
                              <span>Audience: {template.audience}</span>
                              <span>Channel: {template.channel}</span>
                            </div>
                          </div>
                          <Button variant="outline" size="sm" data-testid={`button-use-template-${template.id}`}>
                            Use Template
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-blue-500" />
                FAQ Management
              </CardTitle>
              <CardDescription>Frequently asked questions and answers for stakeholders</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <div className="space-y-3">
                  {faqs.map((faq) => (
                    <div key={faq.id} className="p-4 rounded-lg bg-muted/50" data-testid={`item-faq-${faq.id}`}>
                      <div className="flex items-start gap-3">
                        <HelpCircle className="h-5 w-5 text-blue-500 mt-0.5 shrink-0" />
                        <div>
                          <p className="font-medium">{faq.question}</p>
                          <p className="text-sm text-muted-foreground mt-1">{faq.answer}</p>
                          <Badge variant="secondary" className="mt-2 text-xs">{faq.category}</Badge>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
              <div className="mt-4 flex justify-end">
                <Button variant="outline" data-testid="button-add-faq">
                  <Plus className="h-4 w-4 mr-2" />
                  Add FAQ
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
