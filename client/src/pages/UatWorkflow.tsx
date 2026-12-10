import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ClipboardCheck, CheckCircle, XCircle, Clock, AlertCircle, Users, MessageSquare, FileCheck, Calendar, Search, Filter, Plus, Send } from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number) {
  const x = Math.sin(seed++) * 10000;
  return x - Math.floor(x);
}

export default function UatWorkflow() {
  const { isDemoMode } = useDemoMode();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTestCase, setSelectedTestCase] = useState<number | null>(null);

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  if (jobs.length === 0) {
    return (
      <div className="p-6">
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <ClipboardCheck className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see the UAT Collaboration Workflow with sample test cases and validation data.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const seed = 67890;

  const testCases = [
    { id: 1, name: "Patient Dashboard Data Accuracy", app: "Patient Analytics Hub", priority: "Critical", status: "passed", tester: "Dr. Sarah Chen", signedOff: true, date: "2026-01-25" },
    { id: 2, name: "Financial Report Calculations", app: "Revenue Analytics", priority: "Critical", status: "passed", tester: "Mark Johnson", signedOff: true, date: "2026-01-24" },
    { id: 3, name: "Claims Processing Metrics", app: "Claims Dashboard", priority: "High", status: "in-progress", tester: "Lisa Wang", signedOff: false, date: "2026-01-28" },
    { id: 4, name: "Staff Scheduling Filters", app: "HR Operations", priority: "Medium", status: "failed", tester: "Tom Baker", signedOff: false, date: "2026-01-27" },
    { id: 5, name: "Inventory Level Thresholds", app: "Supply Chain Monitor", priority: "High", status: "passed", tester: "Amy Rodriguez", signedOff: true, date: "2026-01-23" },
    { id: 6, name: "Quality Metrics Drill-down", app: "Quality Assurance Hub", priority: "Medium", status: "pending", tester: "Unassigned", signedOff: false, date: null },
    { id: 7, name: "Executive Summary Charts", app: "Leadership Dashboard", priority: "Critical", status: "in-progress", tester: "Dr. Michael Lee", signedOff: false, date: "2026-01-28" },
    { id: 8, name: "Compliance Report Export", app: "Regulatory Compliance", priority: "High", status: "passed", tester: "Jennifer Kim", signedOff: true, date: "2026-01-22" },
  ];

  const issues = [
    { id: 1, testCaseId: 4, severity: "High", title: "Date filter not applying correctly", description: "When selecting custom date range, the filter shows all records instead of filtered subset.", reporter: "Tom Baker", status: "Open", created: "2026-01-27" },
    { id: 2, testCaseId: 3, severity: "Medium", title: "Slow loading on claims summary", description: "Initial page load takes 8+ seconds with 10k+ claims. Performance optimization needed.", reporter: "Lisa Wang", status: "In Progress", created: "2026-01-26" },
    { id: 3, testCaseId: 7, severity: "Low", title: "Chart tooltip formatting", description: "Currency values in tooltips missing thousand separators.", reporter: "Dr. Michael Lee", status: "Open", created: "2026-01-28" },
  ];

  const stakeholders = [
    { name: "Dr. Sarah Chen", role: "Clinical Director", signoffs: 12, pending: 2, avatar: "SC" },
    { name: "Mark Johnson", role: "Finance Manager", signoffs: 8, pending: 1, avatar: "MJ" },
    { name: "Lisa Wang", role: "Operations Lead", signoffs: 15, pending: 4, avatar: "LW" },
    { name: "Jennifer Kim", role: "Compliance Officer", signoffs: 6, pending: 0, avatar: "JK" },
  ];

  const comments = [
    { id: 1, testCaseId: 4, author: "Tom Baker", message: "Found the root cause - the date parameter binding is incorrect in the DAX measure.", time: "2 hours ago" },
    { id: 2, testCaseId: 4, author: "Dev Team", message: "Fix deployed to staging. Please re-test when convenient.", time: "1 hour ago" },
    { id: 3, testCaseId: 3, author: "Lisa Wang", message: "Testing the new incremental refresh configuration now.", time: "30 mins ago" },
  ];

  const passedCount = testCases.filter(t => t.status === "passed").length;
  const failedCount = testCases.filter(t => t.status === "failed").length;
  const inProgressCount = testCases.filter(t => t.status === "in-progress").length;
  const pendingCount = testCases.filter(t => t.status === "pending").length;
  const signedOffCount = testCases.filter(t => t.signedOff).length;

  const filteredTestCases = testCases.filter(tc => 
    tc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    tc.app.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "passed": return <CheckCircle className="h-4 w-4 text-green-500" />;
      case "failed": return <XCircle className="h-4 w-4 text-red-500" />;
      case "in-progress": return <Clock className="h-4 w-4 text-blue-500" />;
      default: return <AlertCircle className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "passed": return <Badge className="bg-green-500/10 text-green-500">Passed</Badge>;
      case "failed": return <Badge variant="destructive">Failed</Badge>;
      case "in-progress": return <Badge className="bg-blue-500/10 text-blue-500">In Progress</Badge>;
      default: return <Badge variant="secondary">Pending</Badge>;
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ClipboardCheck className="h-6 w-6 text-primary" />
            UAT Collaboration Workflow
          </h1>
          <p className="text-muted-foreground">
            Structured user acceptance testing with stakeholder sign-off tracking
          </p>
        </div>
        <Button data-testid="button-new-test-case">
          <Plus className="h-4 w-4 mr-2" />
          New Test Case
        </Button>
      </div>

      <div className="grid grid-cols-5 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Tests</p>
                <p className="text-2xl font-bold">{testCases.length}</p>
              </div>
              <ClipboardCheck className="h-8 w-8 text-muted-foreground" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Passed</p>
                <p className="text-2xl font-bold text-green-500">{passedCount}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Failed</p>
                <p className="text-2xl font-bold text-red-500">{failedCount}</p>
              </div>
              <XCircle className="h-8 w-8 text-red-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">In Progress</p>
                <p className="text-2xl font-bold text-blue-500">{inProgressCount}</p>
              </div>
              <Clock className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Signed Off</p>
                <p className="text-2xl font-bold text-purple-500">{signedOffCount}</p>
              </div>
              <FileCheck className="h-8 w-8 text-purple-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <span>UAT Progress</span>
          <span className="font-medium">{Math.round((passedCount / testCases.length) * 100)}% Complete</span>
        </div>
        <Progress value={(passedCount / testCases.length) * 100} />
      </div>

      <Tabs defaultValue="test-cases" className="space-y-4">
        <TabsList>
          <TabsTrigger value="test-cases" data-testid="tab-test-cases">Test Cases</TabsTrigger>
          <TabsTrigger value="issues" data-testid="tab-issues">Issues ({issues.length})</TabsTrigger>
          <TabsTrigger value="stakeholders" data-testid="tab-stakeholders">Stakeholders</TabsTrigger>
          <TabsTrigger value="activity" data-testid="tab-activity">Activity</TabsTrigger>
        </TabsList>

        <TabsContent value="test-cases" className="space-y-4">
          <div className="flex gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input 
                placeholder="Search test cases..." 
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="input-search-tests"
              />
            </div>
            <Button variant="outline">
              <Filter className="h-4 w-4 mr-2" />
              Filter
            </Button>
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="divide-y">
                {filteredTestCases.map((tc) => (
                  <div 
                    key={tc.id} 
                    className={`p-4 hover-elevate cursor-pointer ${selectedTestCase === tc.id ? "bg-muted" : ""}`}
                    onClick={() => setSelectedTestCase(tc.id)}
                    data-testid={`test-case-${tc.id}`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {getStatusIcon(tc.status)}
                        <div>
                          <p className="font-medium">{tc.name}</p>
                          <p className="text-sm text-muted-foreground">{tc.app}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        <Badge variant={tc.priority === "Critical" ? "destructive" : tc.priority === "High" ? "default" : "secondary"}>
                          {tc.priority}
                        </Badge>
                        {getStatusBadge(tc.status)}
                        {tc.signedOff && (
                          <Badge className="bg-purple-500/10 text-purple-500">
                            <FileCheck className="h-3 w-3 mr-1" />
                            Signed Off
                          </Badge>
                        )}
                        <div className="text-right text-sm">
                          <p className="font-medium">{tc.tester}</p>
                          {tc.date && <p className="text-muted-foreground">{tc.date}</p>}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="issues" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Open Issues</CardTitle>
              <CardDescription>Issues reported during UAT testing</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {issues.map((issue) => (
                  <div key={issue.id} className="p-4 border rounded-lg">
                    <div className="flex items-start justify-between">
                      <div className="flex items-start gap-3">
                        <Badge variant={issue.severity === "High" ? "destructive" : issue.severity === "Medium" ? "default" : "secondary"}>
                          {issue.severity}
                        </Badge>
                        <div>
                          <p className="font-medium">{issue.title}</p>
                          <p className="text-sm text-muted-foreground mt-1">{issue.description}</p>
                          <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                            <span>Reported by {issue.reporter}</span>
                            <span>{issue.created}</span>
                          </div>
                        </div>
                      </div>
                      <Badge variant={issue.status === "Open" ? "outline" : "secondary"}>
                        {issue.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="stakeholders" className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {stakeholders.map((stakeholder, i) => (
              <Card key={i}>
                <CardContent className="pt-6">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                      {stakeholder.avatar}
                    </div>
                    <div className="flex-1">
                      <p className="font-medium">{stakeholder.name}</p>
                      <p className="text-sm text-muted-foreground">{stakeholder.role}</p>
                    </div>
                    <div className="text-right">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        <span className="font-medium">{stakeholder.signoffs}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">{stakeholder.pending} pending</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Sign-off Status by Department
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Clinical</span>
                    <span>85%</span>
                  </div>
                  <Progress value={85} />
                </div>
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Finance</span>
                    <span>92%</span>
                  </div>
                  <Progress value={92} />
                </div>
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Operations</span>
                    <span>78%</span>
                  </div>
                  <Progress value={78} />
                </div>
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Compliance</span>
                    <span>100%</span>
                  </div>
                  <Progress value={100} />
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5" />
                Recent Activity
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {comments.map((comment) => (
                  <div key={comment.id} className="flex gap-3">
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold">
                      {comment.author.split(" ").map(n => n[0]).join("")}
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{comment.author}</span>
                        <span className="text-xs text-muted-foreground">{comment.time}</span>
                      </div>
                      <p className="text-sm mt-1">{comment.message}</p>
                      <Badge variant="outline" className="mt-2 text-xs">
                        Test Case #{comment.testCaseId}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 mt-6 pt-4 border-t">
                <Input placeholder="Add a comment..." className="flex-1" data-testid="input-comment" />
                <Button size="icon" data-testid="button-send-comment">
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
