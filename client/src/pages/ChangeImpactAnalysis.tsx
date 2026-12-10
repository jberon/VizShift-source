import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChangeImpactReport } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Users,
  Building2,
  AlertTriangle,
  Download,
  BookOpen,
  MessageSquare,
  Briefcase,
  GraduationCap,
  Mail,
  FileText,
  TrendingUp,
  Clock,
  ArrowRight,
  Copy,
  CheckCircle,
} from "lucide-react";
import { exportToHTML } from "@/lib/exportUtils";

interface Department {
  id: string;
  name: string;
  totalUsers: number;
  impactedUsers: number;
  reportCount: number;
  impactLevel: "high" | "medium" | "low";
  keyStakeholder: string;
  trainingNeeded: string[];
}

interface ProcessImpact {
  id: string;
  process: string;
  department: string;
  currentSystem: string;
  changeType: "replaced" | "modified" | "new" | "retired";
  complexity: "high" | "medium" | "low";
  downtime: string;
  dependencies: string[];
}

interface TrainingNeed {
  role: string;
  users: number;
  courses: string[];
  estimatedHours: number;
  priority: "critical" | "high" | "medium" | "low";
  deadline: string;
}

interface CommunicationTemplate {
  id: string;
  name: string;
  audience: string;
  timing: string;
  channel: string;
  template: string;
}


const communicationTemplates: CommunicationTemplate[] = [
  {
    id: "t1",
    name: "Initial Announcement",
    audience: "All Users",
    timing: "4 weeks before migration",
    channel: "Email + Town Hall",
    template: `Subject: Upcoming Analytics Platform Migration - Qlik to Power BI

Dear Team,

We are excited to announce that [Organization] will be migrating our analytics platform from Qlik to Microsoft Power BI. This strategic initiative will enhance our data capabilities and provide improved self-service analytics.

Key Dates:
- Migration Start: [Date]
- Training Period: [Date Range]
- Go-Live: [Date]

What This Means For You:
- Your existing reports will be migrated to Power BI
- Training sessions will be available for all users
- Support resources will be provided throughout the transition

Next Steps:
- Attend the upcoming Town Hall on [Date] for more details
- Look for training registration emails in the coming weeks
- Reach out to [Contact] with questions

We are committed to making this transition as smooth as possible.

Best regards,
[Leadership]`,
  },
  {
    id: "t2",
    name: "Training Invitation",
    audience: "Report Developers & Power Users",
    timing: "2 weeks before training",
    channel: "Email",
    template: `Subject: Power BI Training Registration - Action Required

Dear [Name],

As part of our analytics platform migration, you have been identified as a [Role] who will benefit from Power BI training.

Your Training Path:
- Course: [Course Name]
- Duration: [X] hours
- Format: [Virtual/In-Person]
- Sessions Available: [Dates]

Please register by [Deadline] using this link: [Registration Link]

Prerequisites:
- Power BI Desktop installed (instructions attached)
- Access to training environment confirmed

Questions? Contact [Training Coordinator]

Best regards,
[Migration Team]`,
  },
  {
    id: "t3",
    name: "Go-Live Notification",
    audience: "All Users",
    timing: "1 week before go-live",
    channel: "Email + Slack/Teams",
    template: `Subject: Power BI Go-Live - [Date] - Important Information

Dear Team,

Power BI will be our primary analytics platform starting [Date]. Here's what you need to know:

IMPORTANT CHANGES:
- Qlik will be read-only after [Date]
- Access Power BI at: [URL]
- Use your existing credentials to log in

FINDING YOUR REPORTS:
- Reports are organized by department in Power BI workspaces
- A mapping guide is available at [Link]
- Bookmarks and favorites will need to be re-created

SUPPORT RESOURCES:
- Help Desk: [Contact]
- Drop-in Support Hours: [Times]
- FAQ and Documentation: [Link]

KNOWN DIFFERENCES:
- Some visualizations may look slightly different
- Filters work similarly but may have new locations
- Export options are available in the File menu

Thank you for your patience during this transition.

[Migration Team]`,
  },
  {
    id: "t4",
    name: "Post-Migration Survey",
    audience: "All Users",
    timing: "2 weeks after go-live",
    channel: "Email",
    template: `Subject: Your Feedback Needed - Power BI Migration Experience

Dear [Name],

It has been two weeks since we migrated to Power BI. Your feedback is essential to ensure our continued success.

Please take 5 minutes to complete our survey: [Survey Link]

We want to know:
- How is your experience with Power BI so far?
- Were the training materials helpful?
- What challenges are you facing?
- What additional support do you need?

Your input will directly influence our ongoing support and training efforts.

Survey closes: [Date]

Thank you for helping us improve!

[Analytics Team]`,
  },
];

function getImpactColor(level: "high" | "medium" | "low") {
  switch (level) {
    case "high": return "text-red-600 bg-red-100 dark:bg-red-900/30";
    case "medium": return "text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30";
    case "low": return "text-green-600 bg-green-100 dark:bg-green-900/30";
  }
}

function getChangeTypeBadge(type: "replaced" | "modified" | "new" | "retired") {
  switch (type) {
    case "replaced": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30", label: "Replaced" };
    case "modified": return { color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30", label: "Modified" };
    case "new": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30", label: "New" };
    case "retired": return { color: "bg-gray-100 text-gray-700 dark:bg-gray-900/30", label: "Retired" };
  }
}

function getPriorityColor(priority: "critical" | "high" | "medium" | "low") {
  switch (priority) {
    case "critical": return "text-red-600 bg-red-100 dark:bg-red-900/30";
    case "high": return "text-orange-600 bg-orange-100 dark:bg-orange-900/30";
    case "medium": return "text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30";
    case "low": return "text-green-600 bg-green-100 dark:bg-green-900/30";
  }
}

export default function ChangeImpactAnalysis() {
  const [copiedTemplate, setCopiedTemplate] = useState<string | null>(null);
  const { data: report, isLoading: reportLoading } = useQuery<ChangeImpactReport>({
    queryKey: ["/api/analytics/change-impact"],
  });
  const departments: Department[] = (report?.departments ?? []) as unknown as Department[];
  const processImpacts: ProcessImpact[] = (report?.processImpacts ?? []) as ProcessImpact[];
  const trainingNeeds: TrainingNeed[] = (report?.trainingNeeds ?? []) as TrainingNeed[];
  void reportLoading;

  const totalUsers = departments.reduce((a, b) => a + b.totalUsers, 0);
  const impactedUsers = departments.reduce((a, b) => a + b.impactedUsers, 0);
  const totalReports = departments.reduce((a, b) => a + b.reportCount, 0);
  const totalTrainingHours = trainingNeeds.reduce((a, b) => a + b.estimatedHours * b.users, 0);

  const handleCopyTemplate = (template: CommunicationTemplate) => {
    navigator.clipboard.writeText(template.template);
    setCopiedTemplate(template.id);
    setTimeout(() => setCopiedTemplate(null), 2000);
  };

  const handleExportTemplates = () => {
    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 900px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Change Impact Analysis Report</h1>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: #ebf8ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #2b6cb0;">${impactedUsers}</div>
            <div style="color: #666;">Impacted Users</div>
          </div>
          <div style="background: #f0fff4; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #276749;">${departments.length}</div>
            <div style="color: #666;">Departments</div>
          </div>
          <div style="background: #faf5ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #6b46c1;">${totalReports}</div>
            <div style="color: #666;">Reports Affected</div>
          </div>
          <div style="background: #fffaf0; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #c05621;">${totalTrainingHours.toLocaleString()}</div>
            <div style="color: #666;">Training Hours</div>
          </div>
        </div>

        <h2 style="color: #1a365d; margin-top: 40px;">Department Impact Summary</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Department</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Impacted Users</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Reports</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Impact Level</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Key Stakeholder</th>
            </tr>
          </thead>
          <tbody>
            ${departments.map(d => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${d.name}</td>
                <td style="padding: 12px;">${d.impactedUsers} of ${d.totalUsers}</td>
                <td style="padding: 12px;">${d.reportCount}</td>
                <td style="padding: 12px;"><span style="color: ${d.impactLevel === 'high' ? '#c53030' : d.impactLevel === 'medium' ? '#d69e2e' : '#38a169'}; font-weight: bold;">${d.impactLevel.toUpperCase()}</span></td>
                <td style="padding: 12px;">${d.keyStakeholder}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <h2 style="color: #1a365d; margin-top: 40px;">Communication Templates</h2>
        ${communicationTemplates.map(t => `
          <div style="background: #f7fafc; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <h3 style="margin: 0 0 10px 0; color: #2d3748;">${t.name}</h3>
            <div style="display: flex; gap: 20px; margin-bottom: 15px; color: #718096; font-size: 14px;">
              <span>Audience: ${t.audience}</span>
              <span>Timing: ${t.timing}</span>
              <span>Channel: ${t.channel}</span>
            </div>
            <pre style="background: white; padding: 15px; border-radius: 4px; white-space: pre-wrap; font-size: 12px; border: 1px solid #e2e8f0;">${t.template}</pre>
          </div>
        `).join("")}

        <div style="margin-top: 40px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "change-impact-analysis.html");
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <TrendingUp className="h-8 w-8 text-primary" />
            Change Impact Analysis
          </h1>
          <p className="text-muted-foreground mt-1">
            Understand the business impact of migration on users, departments, and processes
          </p>
        </div>
        <Button onClick={handleExportTemplates} data-testid="button-export-impact">
          <Download className="mr-2 h-4 w-4" />
          Export Report
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card data-testid="card-impacted-users">
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-900/30">
                <Users className="h-7 w-7 text-blue-600" />
              </div>
              <div>
                <div className="text-3xl font-bold">{impactedUsers}</div>
                <div className="text-sm text-muted-foreground">of {totalUsers} users impacted</div>
              </div>
            </div>
            <Progress value={(impactedUsers / totalUsers) * 100} className="mt-4 h-2" />
          </CardContent>
        </Card>

        <Card data-testid="card-departments">
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-purple-100 dark:bg-purple-900/30">
                <Building2 className="h-7 w-7 text-purple-600" />
              </div>
              <div>
                <div className="text-3xl font-bold">{departments.length}</div>
                <div className="text-sm text-muted-foreground">Departments affected</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-reports">
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-green-100 dark:bg-green-900/30">
                <FileText className="h-7 w-7 text-green-600" />
              </div>
              <div>
                <div className="text-3xl font-bold">{totalReports}</div>
                <div className="text-sm text-muted-foreground">Reports affected</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-training-hours">
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-900/30">
                <Clock className="h-7 w-7 text-orange-600" />
              </div>
              <div>
                <div className="text-3xl font-bold">{totalTrainingHours.toLocaleString()}</div>
                <div className="text-sm text-muted-foreground">Total training hours</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="departments" className="space-y-4">
        <TabsList>
          <TabsTrigger value="departments" data-testid="tab-departments">
            <Building2 className="mr-2 h-4 w-4" />
            By Department
          </TabsTrigger>
          <TabsTrigger value="processes" data-testid="tab-processes">
            <Briefcase className="mr-2 h-4 w-4" />
            Process Impact
          </TabsTrigger>
          <TabsTrigger value="training" data-testid="tab-training">
            <GraduationCap className="mr-2 h-4 w-4" />
            Training Needs
          </TabsTrigger>
          <TabsTrigger value="communications" data-testid="tab-communications">
            <MessageSquare className="mr-2 h-4 w-4" />
            Communications
          </TabsTrigger>
        </TabsList>

        <TabsContent value="departments">
          <Card>
            <CardHeader>
              <CardTitle>Department Impact Summary</CardTitle>
              <CardDescription>Impact analysis by organizational department</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Department</TableHead>
                    <TableHead>Users Impacted</TableHead>
                    <TableHead>Reports</TableHead>
                    <TableHead>Impact Level</TableHead>
                    <TableHead>Key Stakeholder</TableHead>
                    <TableHead>Training Needed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.map((dept) => (
                    <TableRow key={dept.id} data-testid={`dept-row-${dept.id}`}>
                      <TableCell className="font-medium">{dept.name}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span>{dept.impactedUsers}</span>
                          <span className="text-muted-foreground text-sm">/ {dept.totalUsers}</span>
                          <Progress value={(dept.impactedUsers / dept.totalUsers) * 100} className="w-16 h-2" />
                        </div>
                      </TableCell>
                      <TableCell>{dept.reportCount}</TableCell>
                      <TableCell>
                        <Badge className={getImpactColor(dept.impactLevel)}>
                          {dept.impactLevel.toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell>{dept.keyStakeholder}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {dept.trainingNeeded.slice(0, 2).map((t, i) => (
                            <Badge key={i} variant="outline" className="text-xs">{t}</Badge>
                          ))}
                          {dept.trainingNeeded.length > 2 && (
                            <Badge variant="outline" className="text-xs">+{dept.trainingNeeded.length - 2}</Badge>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="processes">
          <Card>
            <CardHeader>
              <CardTitle>Business Process Impact</CardTitle>
              <CardDescription>How key business processes will be affected by the migration</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Process</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Change Type</TableHead>
                    <TableHead>Complexity</TableHead>
                    <TableHead>Expected Downtime</TableHead>
                    <TableHead>Dependencies</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {processImpacts.map((process) => {
                    const changeType = getChangeTypeBadge(process.changeType);
                    return (
                      <TableRow key={process.id} data-testid={`process-row-${process.id}`}>
                        <TableCell className="font-medium">{process.process}</TableCell>
                        <TableCell>{process.department}</TableCell>
                        <TableCell>
                          <Badge className={changeType.color}>{changeType.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge className={getImpactColor(process.complexity)}>
                            {process.complexity.toUpperCase()}
                          </Badge>
                        </TableCell>
                        <TableCell>{process.downtime}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {process.dependencies.slice(0, 2).map((d, i) => (
                              <Badge key={i} variant="secondary" className="text-xs">{d}</Badge>
                            ))}
                            {process.dependencies.length > 2 && (
                              <Badge variant="secondary" className="text-xs">+{process.dependencies.length - 2}</Badge>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="training">
          <Card>
            <CardHeader>
              <CardTitle>Training Needs Matrix</CardTitle>
              <CardDescription>Training requirements by role with estimated effort</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Role</TableHead>
                    <TableHead>Users</TableHead>
                    <TableHead>Required Courses</TableHead>
                    <TableHead>Hours/Person</TableHead>
                    <TableHead>Total Hours</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Deadline</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trainingNeeds.map((need, idx) => (
                    <TableRow key={idx} data-testid={`training-row-${idx}`}>
                      <TableCell className="font-medium">{need.role}</TableCell>
                      <TableCell>{need.users}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {need.courses.map((c, i) => (
                            <Badge key={i} variant="outline" className="text-xs">{c}</Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell>{need.estimatedHours}h</TableCell>
                      <TableCell className="font-medium">{(need.estimatedHours * need.users).toLocaleString()}h</TableCell>
                      <TableCell>
                        <Badge className={getPriorityColor(need.priority)}>
                          {need.priority.toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell>{need.deadline}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="communications">
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Communication Templates</CardTitle>
                <CardDescription>Ready-to-use communication templates for stakeholder engagement</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {communicationTemplates.map((template) => (
                    <div
                      key={template.id}
                      className="p-4 rounded-lg border hover-elevate"
                      data-testid={`template-${template.id}`}
                    >
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                            {template.channel.includes("Email") ? (
                              <Mail className="h-5 w-5 text-primary" />
                            ) : (
                              <MessageSquare className="h-5 w-5 text-primary" />
                            )}
                          </div>
                          <div>
                            <h4 className="font-semibold">{template.name}</h4>
                            <div className="flex items-center gap-4 text-sm text-muted-foreground">
                              <span className="flex items-center gap-1">
                                <Users className="h-3 w-3" />
                                {template.audience}
                              </span>
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {template.timing}
                              </span>
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleCopyTemplate(template)}
                          data-testid={`button-copy-${template.id}`}
                        >
                          {copiedTemplate === template.id ? (
                            <>
                              <CheckCircle className="mr-2 h-4 w-4 text-green-500" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="mr-2 h-4 w-4" />
                              Copy Template
                            </>
                          )}
                        </Button>
                      </div>
                      <div className="bg-muted/50 rounded-lg p-4 text-sm font-mono whitespace-pre-wrap max-h-48 overflow-y-auto">
                        {template.template.slice(0, 300)}...
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <Card className="bg-primary/5 border-primary/20">
        <CardContent className="pt-6">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
              <BookOpen className="h-6 w-6 text-primary" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold">Need more training resources?</h3>
              <p className="text-sm text-muted-foreground">
                Explore our Training Modules for comprehensive Power BI courses and certifications.
              </p>
            </div>
            <Button asChild data-testid="button-go-to-training">
              <a href="/training">
                View Training
                <ArrowRight className="ml-2 h-4 w-4" />
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
