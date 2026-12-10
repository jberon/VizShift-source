import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MessageSquare,
  Users,
  CheckCircle,
  XCircle,
  Clock,
  AtSign,
  Send,
  Filter,
  Search,
  Pin,
  Bell,
  BellOff,
  History,
  FileCheck,
  AlertCircle,
  ThumbsUp,
  ThumbsDown,
  MoreHorizontal,
  Eye,
  Edit3,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { DemoModeEmptyState } from "@/components/DemoModeEmptyState";
import { SampleDataBadge } from "@/components/SampleDataBadge";

interface DashboardReview {
  id: string;
  name: string;
  description: string;
  status: "pending" | "approved" | "changes_requested" | "in_review";
  priority: "high" | "medium" | "low";
  submittedBy: TeamMember;
  assignedTo: TeamMember[];
  submittedAt: string;
  lastUpdated: string;
  commentCount: number;
  annotationCount: number;
}

interface TeamMember {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: string;
}

interface Comment {
  id: string;
  dashboardId: string;
  author: TeamMember;
  content: string;
  mentions: string[];
  createdAt: string;
  replies: Comment[];
  resolved: boolean;
}

interface Annotation {
  id: string;
  dashboardId: string;
  author: TeamMember;
  content: string;
  position: { x: number; y: number };
  createdAt: string;
  resolved: boolean;
}

interface ReviewHistoryItem {
  id: string;
  dashboardId: string;
  action: string;
  actor: TeamMember;
  details: string;
  timestamp: string;
}

const teamMembers: TeamMember[] = [
  { id: "u1", name: "Dr. Sarah Chen", email: "sarah.chen@hospital.org", role: "Clinical Director", avatar: "" },
  { id: "u2", name: "Michael Roberts", email: "michael.roberts@hospital.org", role: "BI Lead", avatar: "" },
  { id: "u3", name: "Jennifer Walsh", email: "jennifer.walsh@hospital.org", role: "Data Analyst", avatar: "" },
  { id: "u4", name: "David Kim", email: "david.kim@hospital.org", role: "QA Engineer", avatar: "" },
  { id: "u5", name: "Patricia Moore", email: "patricia.moore@hospital.org", role: "Product Owner", avatar: "" },
  { id: "u6", name: "James Wilson", email: "james.wilson@hospital.org", role: "Developer", avatar: "" },
];

const dashboardReviews: DashboardReview[] = [
  { id: "dr1", name: "Patient Analytics Hub", description: "Main patient metrics and KPIs dashboard", status: "pending", priority: "high", submittedBy: teamMembers[2], assignedTo: [teamMembers[0], teamMembers[1]], submittedAt: "2026-01-27T10:30:00", lastUpdated: "2026-01-28T09:15:00", commentCount: 5, annotationCount: 3 },
  { id: "dr2", name: "Revenue Analytics Dashboard", description: "Financial performance and revenue tracking", status: "approved", priority: "high", submittedBy: teamMembers[5], assignedTo: [teamMembers[1]], submittedAt: "2026-01-25T14:00:00", lastUpdated: "2026-01-27T16:45:00", commentCount: 8, annotationCount: 2 },
  { id: "dr3", name: "Claims Processing Monitor", description: "Real-time claims status and processing metrics", status: "changes_requested", priority: "medium", submittedBy: teamMembers[2], assignedTo: [teamMembers[3], teamMembers[4]], submittedAt: "2026-01-26T09:00:00", lastUpdated: "2026-01-28T11:30:00", commentCount: 12, annotationCount: 7 },
  { id: "dr4", name: "Staff Scheduling Overview", description: "HR scheduling and workforce analytics", status: "in_review", priority: "low", submittedBy: teamMembers[5], assignedTo: [teamMembers[0]], submittedAt: "2026-01-28T08:00:00", lastUpdated: "2026-01-28T14:00:00", commentCount: 2, annotationCount: 1 },
  { id: "dr5", name: "Quality Assurance Metrics", description: "Quality control and compliance dashboard", status: "pending", priority: "high", submittedBy: teamMembers[3], assignedTo: [teamMembers[4], teamMembers[1]], submittedAt: "2026-01-28T07:30:00", lastUpdated: "2026-01-28T07:30:00", commentCount: 0, annotationCount: 0 },
  { id: "dr6", name: "Executive Summary Dashboard", description: "C-suite overview with key organizational metrics", status: "approved", priority: "medium", submittedBy: teamMembers[1], assignedTo: [teamMembers[0]], submittedAt: "2026-01-24T11:00:00", lastUpdated: "2026-01-26T10:00:00", commentCount: 4, annotationCount: 0 },
];

const comments: Comment[] = [
  { id: "c1", dashboardId: "dr1", author: teamMembers[0], content: "The patient admission trend chart needs to include weekend data. Currently it's filtering those out which skews the weekly averages.", mentions: [], createdAt: "2026-01-28T09:15:00", replies: [
    { id: "c1r1", dashboardId: "dr1", author: teamMembers[2], content: "@Dr. Sarah Chen Good catch! I'll update the DAX measure to include weekends. Should be ready for review by EOD.", mentions: ["Dr. Sarah Chen"], createdAt: "2026-01-28T10:30:00", replies: [], resolved: false }
  ], resolved: false },
  { id: "c2", dashboardId: "dr1", author: teamMembers[1], content: "The color scheme for critical alerts needs to be more visible. Consider using the standardized red (#E53935) from our design system.", mentions: [], createdAt: "2026-01-27T14:00:00", replies: [], resolved: true },
  { id: "c3", dashboardId: "dr3", author: teamMembers[3], content: "Found a calculation error in the claims rejection rate. The denominator should exclude pending claims, not include them.", mentions: [], createdAt: "2026-01-28T11:30:00", replies: [
    { id: "c3r1", dashboardId: "dr3", author: teamMembers[4], content: "@David Kim @Michael Roberts Can we get this prioritized? This affects the accuracy of our monthly reports.", mentions: ["David Kim", "Michael Roberts"], createdAt: "2026-01-28T11:45:00", replies: [], resolved: false }
  ], resolved: false },
  { id: "c4", dashboardId: "dr3", author: teamMembers[4], content: "The drill-through functionality for individual claims is not working as expected. Clicking on a claim ID should navigate to the detail view.", mentions: [], createdAt: "2026-01-27T16:00:00", replies: [], resolved: false },
];

const annotations: Annotation[] = [
  { id: "a1", dashboardId: "dr1", author: teamMembers[0], content: "This KPI tile should have a sparkline showing 7-day trend", position: { x: 120, y: 85 }, createdAt: "2026-01-28T08:30:00", resolved: false },
  { id: "a2", dashboardId: "dr1", author: teamMembers[1], content: "Font size too small for accessibility compliance", position: { x: 340, y: 200 }, createdAt: "2026-01-27T15:00:00", resolved: true },
  { id: "a3", dashboardId: "dr3", author: teamMembers[3], content: "Add tooltip explaining the rejection codes", position: { x: 450, y: 150 }, createdAt: "2026-01-28T10:00:00", resolved: false },
  { id: "a4", dashboardId: "dr3", author: teamMembers[4], content: "This chart overlaps with the filter pane on smaller screens", position: { x: 280, y: 320 }, createdAt: "2026-01-27T14:30:00", resolved: false },
];

const reviewHistory: ReviewHistoryItem[] = [
  { id: "h1", dashboardId: "dr1", action: "Comment Added", actor: teamMembers[0], details: "Added feedback on patient admission chart", timestamp: "2026-01-28T09:15:00" },
  { id: "h2", dashboardId: "dr2", action: "Approved", actor: teamMembers[1], details: "Dashboard approved for production deployment", timestamp: "2026-01-27T16:45:00" },
  { id: "h3", dashboardId: "dr3", action: "Changes Requested", actor: teamMembers[4], details: "Requested fixes for calculation errors and drill-through", timestamp: "2026-01-28T11:30:00" },
  { id: "h4", dashboardId: "dr1", action: "Annotation Added", actor: teamMembers[1], details: "Added annotation for accessibility fix", timestamp: "2026-01-27T15:00:00" },
  { id: "h5", dashboardId: "dr4", action: "Review Started", actor: teamMembers[0], details: "Began reviewing Staff Scheduling dashboard", timestamp: "2026-01-28T14:00:00" },
  { id: "h6", dashboardId: "dr6", action: "Approved", actor: teamMembers[0], details: "Executive dashboard approved with no changes", timestamp: "2026-01-26T10:00:00" },
  { id: "h7", dashboardId: "dr3", action: "Assigned", actor: teamMembers[2], details: "Assigned to David Kim and Patricia Moore for review", timestamp: "2026-01-26T09:30:00" },
  { id: "h8", dashboardId: "dr5", action: "Submitted", actor: teamMembers[3], details: "Submitted Quality Assurance Metrics for review", timestamp: "2026-01-28T07:30:00" },
];

function getStatusBadge(status: DashboardReview["status"]) {
  switch (status) {
    case "pending":
      return <Badge variant="secondary"><Clock className="h-3 w-3 mr-1" />Pending Review</Badge>;
    case "approved":
      return <Badge className="bg-green-500/10 text-green-600"><CheckCircle className="h-3 w-3 mr-1" />Approved</Badge>;
    case "changes_requested":
      return <Badge className="bg-orange-500/10 text-orange-600"><AlertCircle className="h-3 w-3 mr-1" />Changes Requested</Badge>;
    case "in_review":
      return <Badge className="bg-blue-500/10 text-blue-600"><Eye className="h-3 w-3 mr-1" />In Review</Badge>;
  }
}

function getPriorityBadge(priority: DashboardReview["priority"]) {
  switch (priority) {
    case "high":
      return <Badge variant="destructive">High</Badge>;
    case "medium":
      return <Badge variant="default">Medium</Badge>;
    case "low":
      return <Badge variant="secondary">Low</Badge>;
  }
}

function getInitials(name: string) {
  return name.split(" ").map(n => n[0]).join("").toUpperCase();
}

function formatTimeAgo(dateString: string) {
  const date = new Date(dateString);
  const now = new Date("2026-01-28T15:00:00");
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}

export default function CollaborationHub() {
  const { isDemoMode } = useDemoMode();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [reviewerFilter, setReviewerFilter] = useState<string>("all");
  const [selectedDashboard, setSelectedDashboard] = useState<string | null>(null);
  const [newComment, setNewComment] = useState("");
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <DemoModeEmptyState
          title="No Collaboration Data"
          description="Dashboard review threads, comments, and annotations are not available yet — this workspace has no collaboration backend connected. Conversion approvals live in the Migration Command Center."
        />
      </div>
    );
  }

  const pendingCount = dashboardReviews.filter(d => d.status === "pending").length;
  const approvedCount = dashboardReviews.filter(d => d.status === "approved").length;
  const changesRequestedCount = dashboardReviews.filter(d => d.status === "changes_requested").length;
  const inReviewCount = dashboardReviews.filter(d => d.status === "in_review").length;

  const filteredReviews = dashboardReviews.filter(review => {
    const matchesSearch = review.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      review.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || review.status === statusFilter;
    const matchesPriority = priorityFilter === "all" || review.priority === priorityFilter;
    const matchesReviewer = reviewerFilter === "all" || 
      review.assignedTo.some(r => r.id === reviewerFilter);
    return matchesSearch && matchesStatus && matchesPriority && matchesReviewer;
  });

  const selectedReview = dashboardReviews.find(d => d.id === selectedDashboard);
  const selectedComments = comments.filter(c => c.dashboardId === selectedDashboard);
  const selectedAnnotations = annotations.filter(a => a.dashboardId === selectedDashboard);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" />
            Team Collaboration Hub
            <SampleDataBadge testId="badge-sample-data-collaboration-hub" />
          </h1>
          <p className="text-muted-foreground">
            Review, comment, and approve dashboard migrations with your team
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={notificationsEnabled ? "default" : "outline"}
            size="icon"
            onClick={() => setNotificationsEnabled(!notificationsEnabled)}
            data-testid="button-toggle-notifications"
          >
            {notificationsEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          </Button>
          <Button data-testid="button-submit-review">
            <FileCheck className="h-4 w-4 mr-2" />
            Submit for Review
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <Card data-testid="card-stat-pending">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Pending Review</p>
                <p className="text-2xl font-bold">{pendingCount}</p>
              </div>
              <Clock className="h-8 w-8 text-muted-foreground" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="card-stat-in-review">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">In Review</p>
                <p className="text-2xl font-bold text-blue-500">{inReviewCount}</p>
              </div>
              <Eye className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="card-stat-approved">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Approved</p>
                <p className="text-2xl font-bold text-green-500">{approvedCount}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-500" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="card-stat-changes">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Changes Requested</p>
                <p className="text-2xl font-bold text-orange-500">{changesRequestedCount}</p>
              </div>
              <XCircle className="h-8 w-8 text-orange-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <span>Review Progress</span>
          <span className="font-medium">{Math.round(((approvedCount) / dashboardReviews.length) * 100)}% Approved</span>
        </div>
        <Progress value={(approvedCount / dashboardReviews.length) * 100} />
      </div>

      <Tabs defaultValue="queue" className="space-y-4">
        <TabsList>
          <TabsTrigger value="queue" data-testid="tab-queue">
            <FileCheck className="h-4 w-4 mr-2" />
            Review Queue
          </TabsTrigger>
          <TabsTrigger value="comments" data-testid="tab-comments">
            <MessageSquare className="h-4 w-4 mr-2" />
            Comments
          </TabsTrigger>
          <TabsTrigger value="annotations" data-testid="tab-annotations">
            <Pin className="h-4 w-4 mr-2" />
            Annotations
          </TabsTrigger>
          <TabsTrigger value="team" data-testid="tab-team">
            <Users className="h-4 w-4 mr-2" />
            Team
          </TabsTrigger>
          <TabsTrigger value="history" data-testid="tab-history">
            <History className="h-4 w-4 mr-2" />
            History
          </TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search dashboards..."
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="input-search-reviews"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[180px]" data-testid="select-status-filter">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="pending">Pending Review</SelectItem>
                <SelectItem value="in_review">In Review</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="changes_requested">Changes Requested</SelectItem>
              </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="w-[150px]" data-testid="select-priority-filter">
                <SelectValue placeholder="Priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priorities</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={reviewerFilter} onValueChange={setReviewerFilter}>
              <SelectTrigger className="w-[180px]" data-testid="select-reviewer-filter">
                <SelectValue placeholder="Reviewer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Reviewers</SelectItem>
                {teamMembers.map(member => (
                  <SelectItem key={member.id} value={member.id}>{member.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Dashboard Reviews</CardTitle>
                <CardDescription>{filteredReviews.length} dashboards in queue</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y">
                  {filteredReviews.map((review) => (
                    <div
                      key={review.id}
                      className={`p-4 hover-elevate cursor-pointer ${selectedDashboard === review.id ? "bg-muted" : ""}`}
                      onClick={() => setSelectedDashboard(review.id)}
                      data-testid={`review-item-${review.id}`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <h4 className="font-medium truncate">{review.name}</h4>
                            {getPriorityBadge(review.priority)}
                            <SampleDataBadge testId={`badge-sample-data-review-${review.id}`} />
                          </div>
                          <p className="text-sm text-muted-foreground truncate">{review.description}</p>
                          <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <MessageSquare className="h-3 w-3" />
                              {review.commentCount}
                            </span>
                            <span className="flex items-center gap-1">
                              <Pin className="h-3 w-3" />
                              {review.annotationCount}
                            </span>
                            <span>Updated {formatTimeAgo(review.lastUpdated)}</span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          {getStatusBadge(review.status)}
                          <div className="flex -space-x-2">
                            {review.assignedTo.slice(0, 3).map((member) => (
                              <Avatar key={member.id} className="h-6 w-6 border-2 border-background">
                                <AvatarFallback className="text-xs">{getInitials(member.name)}</AvatarFallback>
                              </Avatar>
                            ))}
                            {review.assignedTo.length > 3 && (
                              <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-xs border-2 border-background">
                                +{review.assignedTo.length - 3}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {selectedReview ? (
              <Card>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle>{selectedReview.name}</CardTitle>
                      <CardDescription>{selectedReview.description}</CardDescription>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" data-testid="button-request-changes">
                        <Edit3 className="h-4 w-4 mr-1" />
                        Request Changes
                      </Button>
                      <Button size="sm" data-testid="button-approve-dashboard">
                        <ThumbsUp className="h-4 w-4 mr-1" />
                        Approve
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground">Submitted by</p>
                      <div className="flex items-center gap-2 mt-1">
                        <Avatar className="h-6 w-6">
                          <AvatarFallback className="text-xs">{getInitials(selectedReview.submittedBy.name)}</AvatarFallback>
                        </Avatar>
                        <span className="font-medium">{selectedReview.submittedBy.name}</span>
                      </div>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Assigned Reviewers</p>
                      <div className="flex items-center gap-1 mt-1">
                        {selectedReview.assignedTo.map((member) => (
                          <Avatar key={member.id} className="h-6 w-6">
                            <AvatarFallback className="text-xs">{getInitials(member.name)}</AvatarFallback>
                          </Avatar>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="border-t pt-4">
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <MessageSquare className="h-4 w-4" />
                      Comments ({selectedComments.length})
                    </h4>
                    <div className="space-y-3 max-h-[300px] overflow-y-auto">
                      {selectedComments.map((comment) => (
                        <div key={comment.id} className="space-y-2">
                          <div className={`p-3 rounded-lg ${comment.resolved ? "bg-muted/50" : "bg-muted"}`}>
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <Avatar className="h-6 w-6">
                                  <AvatarFallback className="text-xs">{getInitials(comment.author.name)}</AvatarFallback>
                                </Avatar>
                                <span className="font-medium text-sm">{comment.author.name}</span>
                                <span className="text-xs text-muted-foreground">{formatTimeAgo(comment.createdAt)}</span>
                              </div>
                              {comment.resolved && (
                                <Badge variant="outline" className="text-xs">
                                  <CheckCircle className="h-3 w-3 mr-1" />
                                  Resolved
                                </Badge>
                              )}
                            </div>
                            <p className="text-sm">{comment.content}</p>
                          </div>
                          {comment.replies.map((reply) => (
                            <div key={reply.id} className="ml-6 p-3 rounded-lg bg-muted/50 border-l-2 border-primary/30">
                              <div className="flex items-center gap-2 mb-2">
                                <Avatar className="h-5 w-5">
                                  <AvatarFallback className="text-xs">{getInitials(reply.author.name)}</AvatarFallback>
                                </Avatar>
                                <span className="font-medium text-sm">{reply.author.name}</span>
                                <span className="text-xs text-muted-foreground">{formatTimeAgo(reply.createdAt)}</span>
                              </div>
                              <p className="text-sm">
                                {reply.mentions.map(mention => (
                                  <span key={mention} className="text-primary font-medium">@{mention} </span>
                                ))}
                                {reply.content.replace(/@\S+/g, "")}
                              </p>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-4">
                      <Input
                        placeholder="Add a comment... Use @ to mention"
                        value={newComment}
                        onChange={(e) => setNewComment(e.target.value)}
                        data-testid="input-new-comment"
                      />
                      <Button size="icon" data-testid="button-send-comment">
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <Eye className="h-12 w-12 text-muted-foreground mb-4" />
                  <h3 className="text-lg font-semibold mb-2">Select a Dashboard</h3>
                  <p className="text-muted-foreground text-center">
                    Click on a dashboard from the queue to view details and comments
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>

        <TabsContent value="comments" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5" />
                All Comments & Discussions
              </CardTitle>
              <CardDescription>View and manage all comments across dashboard reviews</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {comments.map((comment) => {
                  const dashboard = dashboardReviews.find(d => d.id === comment.dashboardId);
                  return (
                    <div key={comment.id} className="p-4 border rounded-lg" data-testid={`comment-${comment.id}`}>
                      <div className="flex items-start gap-3">
                        <Avatar className="h-10 w-10">
                          <AvatarFallback>{getInitials(comment.author.name)}</AvatarFallback>
                        </Avatar>
                        <div className="flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium">{comment.author.name}</span>
                            <span className="text-muted-foreground text-sm">commented on</span>
                            <Badge variant="outline">{dashboard?.name}</Badge>
                            <span className="text-xs text-muted-foreground">{formatTimeAgo(comment.createdAt)}</span>
                          </div>
                          <p className="mt-2 text-sm">{comment.content}</p>
                          {comment.replies.length > 0 && (
                            <div className="mt-3 pl-4 border-l-2 border-muted space-y-2">
                              {comment.replies.map((reply) => (
                                <div key={reply.id} className="text-sm">
                                  <span className="font-medium">{reply.author.name}</span>
                                  <span className="text-muted-foreground ml-2">{formatTimeAgo(reply.createdAt)}</span>
                                  <p className="mt-1">
                                    {reply.mentions.map(mention => (
                                      <span key={mention} className="text-primary font-medium">
                                        <AtSign className="h-3 w-3 inline" />{mention}{" "}
                                      </span>
                                    ))}
                                    {reply.content.replace(/@\S+/g, "")}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {comment.resolved ? (
                            <Badge className="bg-green-500/10 text-green-600">
                              <CheckCircle className="h-3 w-3 mr-1" />
                              Resolved
                            </Badge>
                          ) : (
                            <Button variant="ghost" size="sm" data-testid={`button-resolve-${comment.id}`}>
                              <CheckCircle className="h-4 w-4 mr-1" />
                              Resolve
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="annotations" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Pin className="h-5 w-5" />
                Dashboard Annotations
              </CardTitle>
              <CardDescription>Visual markers and notes pinned to specific dashboard elements</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {annotations.map((annotation) => {
                  const dashboard = dashboardReviews.find(d => d.id === annotation.dashboardId);
                  return (
                    <div
                      key={annotation.id}
                      className={`p-4 border rounded-lg ${annotation.resolved ? "opacity-60" : ""}`}
                      data-testid={`annotation-${annotation.id}`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                          <Pin className="h-4 w-4" />
                        </div>
                        <div className="flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium">{annotation.author.name}</span>
                            <span className="text-muted-foreground text-sm">on</span>
                            <Badge variant="outline">{dashboard?.name}</Badge>
                            <Badge variant="secondary" className="text-xs">
                              Position: ({annotation.position.x}, {annotation.position.y})
                            </Badge>
                          </div>
                          <p className="mt-2 text-sm">{annotation.content}</p>
                          <p className="text-xs text-muted-foreground mt-1">{formatTimeAgo(annotation.createdAt)}</p>
                        </div>
                        <div>
                          {annotation.resolved ? (
                            <Badge className="bg-green-500/10 text-green-600">
                              <CheckCircle className="h-3 w-3 mr-1" />
                              Resolved
                            </Badge>
                          ) : (
                            <Button variant="ghost" size="sm" data-testid={`button-resolve-annotation-${annotation.id}`}>
                              <CheckCircle className="h-4 w-4 mr-1" />
                              Resolve
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="team" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {teamMembers.map((member) => {
              const assignedReviews = dashboardReviews.filter(r => 
                r.assignedTo.some(a => a.id === member.id)
              );
              const completedReviews = assignedReviews.filter(r => r.status === "approved").length;
              const pendingReviews = assignedReviews.filter(r => r.status !== "approved").length;
              
              return (
                <Card key={member.id} data-testid={`team-member-${member.id}`}>
                  <CardContent className="pt-6">
                    <div className="flex items-start gap-4">
                      <Avatar className="h-12 w-12">
                        <AvatarFallback>{getInitials(member.name)}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <h4 className="font-medium">{member.name}</h4>
                        <p className="text-sm text-muted-foreground">{member.role}</p>
                        <p className="text-xs text-muted-foreground">{member.email}</p>
                        <div className="flex items-center gap-4 mt-3">
                          <div className="text-center">
                            <p className="text-lg font-bold text-green-500">{completedReviews}</p>
                            <p className="text-xs text-muted-foreground">Approved</p>
                          </div>
                          <div className="text-center">
                            <p className="text-lg font-bold text-orange-500">{pendingReviews}</p>
                            <p className="text-xs text-muted-foreground">Pending</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="history" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="h-5 w-5" />
                Review History Timeline
              </CardTitle>
              <CardDescription>Complete activity log for all dashboard reviews</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="relative">
                <div className="absolute left-4 top-0 bottom-0 w-px bg-border" />
                <div className="space-y-6">
                  {reviewHistory.map((item) => {
                    const dashboard = dashboardReviews.find(d => d.id === item.dashboardId);
                    let actionIcon = <MessageSquare className="h-4 w-4" />;
                    let actionColor = "bg-muted text-muted-foreground";
                    
                    if (item.action === "Approved") {
                      actionIcon = <CheckCircle className="h-4 w-4" />;
                      actionColor = "bg-green-500/10 text-green-600";
                    } else if (item.action === "Changes Requested") {
                      actionIcon = <AlertCircle className="h-4 w-4" />;
                      actionColor = "bg-orange-500/10 text-orange-600";
                    } else if (item.action === "Submitted") {
                      actionIcon = <FileCheck className="h-4 w-4" />;
                      actionColor = "bg-blue-500/10 text-blue-600";
                    } else if (item.action === "Annotation Added") {
                      actionIcon = <Pin className="h-4 w-4" />;
                      actionColor = "bg-purple-500/10 text-purple-600";
                    } else if (item.action === "Review Started") {
                      actionIcon = <Eye className="h-4 w-4" />;
                      actionColor = "bg-blue-500/10 text-blue-600";
                    } else if (item.action === "Assigned") {
                      actionIcon = <Users className="h-4 w-4" />;
                      actionColor = "bg-muted text-foreground";
                    }

                    return (
                      <div key={item.id} className="relative pl-10" data-testid={`history-item-${item.id}`}>
                        <div className={`absolute left-0 top-1 flex h-8 w-8 items-center justify-center rounded-full ${actionColor}`}>
                          {actionIcon}
                        </div>
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium">{item.actor.name}</span>
                              <span className="text-muted-foreground text-sm">{item.action.toLowerCase()}</span>
                              <Badge variant="outline">{dashboard?.name}</Badge>
                            </div>
                            <p className="text-sm text-muted-foreground mt-1">{item.details}</p>
                          </div>
                          <span className="text-xs text-muted-foreground whitespace-nowrap">
                            {formatTimeAgo(item.timestamp)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
