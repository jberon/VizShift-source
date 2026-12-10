import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Shield,
  Download,
  AlertTriangle,
  CheckCircle,
  Clock,
  Users,
  FileText,
  Play,
  TestTube,
  BookOpen,
  Zap,
  Database,
  Mail,
  ArrowRight,
  Calendar,
  Bug,
  Lightbulb,
  ClipboardList,
  Target,
  UserCheck,
  FileCheck,
  RotateCcw,
  Circle,
  CheckCircle2,
} from "lucide-react";
import { exportToHTML, exportToMarkdown } from "@/lib/exportUtils";

interface TriggerCondition {
  id: string;
  category: string;
  condition: string;
  severity: "critical" | "major" | "minor";
  threshold: string;
  owner: string;
}

interface RollbackStep {
  id: string;
  order: number;
  phase: string;
  action: string;
  responsible: string;
  estimatedTime: string;
  dependencies: string[];
  completed: boolean;
}

interface ResponsibilityItem {
  id: string;
  role: string;
  name: string;
  responsibilities: string[];
  contactInfo: string;
}

interface DrillSchedule {
  id: string;
  name: string;
  scheduledDate: string;
  status: "scheduled" | "completed" | "cancelled";
  participants: string[];
  notes: string;
}

interface TestLog {
  id: string;
  testName: string;
  executedDate: string;
  result: "passed" | "failed" | "partial";
  issues: string[];
  duration: string;
}

interface Issue {
  id: string;
  title: string;
  severity: "critical" | "major" | "minor";
  status: "open" | "in-progress" | "resolved";
  assignee: string;
  description: string;
}

interface LessonLearned {
  id: string;
  title: string;
  category: string;
  description: string;
  recommendation: string;
  dateLogged: string;
}

const defaultTriggerConditions: TriggerCondition[] = [
  { id: "tc1", category: "Data Integrity", condition: "Data discrepancy exceeds acceptable threshold", severity: "critical", threshold: "> 1% variance", owner: "Data Team Lead" },
  { id: "tc2", category: "Performance", condition: "Report load time exceeds baseline by 300%", severity: "major", threshold: "> 15 seconds", owner: "Performance Lead" },
  { id: "tc3", category: "Availability", condition: "Service outage lasting more than 30 minutes", severity: "critical", threshold: "> 30 min downtime", owner: "IT Operations" },
  { id: "tc4", category: "User Access", condition: "More than 20% of users cannot access reports", severity: "critical", threshold: "> 20% affected", owner: "Security Team" },
  { id: "tc5", category: "Data Refresh", condition: "Consecutive refresh failures", severity: "major", threshold: "> 3 failures", owner: "Data Engineering" },
  { id: "tc6", category: "Security", condition: "Unauthorized data access detected", severity: "critical", threshold: "Any incident", owner: "Security Team" },
];

const defaultRollbackSteps: RollbackStep[] = [
  { id: "rs1", order: 1, phase: "Initiation", action: "Confirm rollback trigger condition has been met", responsible: "Migration Lead", estimatedTime: "5 min", dependencies: [], completed: false },
  { id: "rs2", order: 2, phase: "Initiation", action: "Assess severity and impact scope", responsible: "Technical Lead", estimatedTime: "10 min", dependencies: ["rs1"], completed: false },
  { id: "rs3", order: 3, phase: "Authorization", action: "Obtain rollback approval from executive sponsor", responsible: "Migration Lead", estimatedTime: "15 min", dependencies: ["rs2"], completed: false },
  { id: "rs4", order: 4, phase: "Authorization", action: "Notify incident response team", responsible: "IT Operations", estimatedTime: "5 min", dependencies: ["rs3"], completed: false },
  { id: "rs5", order: 5, phase: "Communication", action: "Send notification to affected stakeholders", responsible: "Communications Lead", estimatedTime: "10 min", dependencies: ["rs4"], completed: false },
  { id: "rs6", order: 6, phase: "Execution", action: "Redirect users to legacy Qlik environment", responsible: "IT Operations", estimatedTime: "15 min", dependencies: ["rs5"], completed: false },
  { id: "rs7", order: 7, phase: "Execution", action: "Restore Qlik servers to full operational capacity", responsible: "Infrastructure Team", estimatedTime: "30 min", dependencies: ["rs6"], completed: false },
  { id: "rs8", order: 8, phase: "Execution", action: "Verify data refresh schedules are active", responsible: "Data Team", estimatedTime: "20 min", dependencies: ["rs7"], completed: false },
  { id: "rs9", order: 9, phase: "Execution", action: "Re-enable user access permissions in Qlik", responsible: "Security Team", estimatedTime: "15 min", dependencies: ["rs7"], completed: false },
  { id: "rs10", order: 10, phase: "Verification", action: "Validate all critical reports are accessible", responsible: "QA Team", estimatedTime: "30 min", dependencies: ["rs8", "rs9"], completed: false },
  { id: "rs11", order: 11, phase: "Verification", action: "Confirm data accuracy in rolled-back environment", responsible: "Data Team", estimatedTime: "45 min", dependencies: ["rs10"], completed: false },
  { id: "rs12", order: 12, phase: "Closure", action: "Send all-clear communication to stakeholders", responsible: "Communications Lead", estimatedTime: "10 min", dependencies: ["rs11"], completed: false },
  { id: "rs13", order: 13, phase: "Closure", action: "Conduct root cause analysis", responsible: "Technical Lead", estimatedTime: "2 hours", dependencies: ["rs12"], completed: false },
  { id: "rs14", order: 14, phase: "Closure", action: "Document lessons learned and update plan", responsible: "Migration Lead", estimatedTime: "1 hour", dependencies: ["rs13"], completed: false },
];

const defaultResponsibilities: ResponsibilityItem[] = [
  { id: "r1", role: "Executive Sponsor", name: "Sarah Chen", responsibilities: ["Final rollback approval", "Escalation point", "Stakeholder communication"], contactInfo: "sarah.chen@company.com" },
  { id: "r2", role: "Migration Lead", name: "Michael Roberts", responsibilities: ["Coordinate rollback execution", "Timeline management", "Status reporting"], contactInfo: "michael.roberts@company.com" },
  { id: "r3", role: "Technical Lead", name: "Jennifer Walsh", responsibilities: ["Technical oversight", "Root cause analysis", "Solution validation"], contactInfo: "jennifer.walsh@company.com" },
  { id: "r4", role: "IT Operations", name: "David Kim", responsibilities: ["Infrastructure restoration", "Service monitoring", "System health verification"], contactInfo: "david.kim@company.com" },
  { id: "r5", role: "Communications Lead", name: "Patricia Moore", responsibilities: ["User notifications", "Status updates", "Documentation"], contactInfo: "patricia.moore@company.com" },
  { id: "r6", role: "Security Lead", name: "James Wilson", responsibilities: ["Access management", "Security verification", "Audit compliance"], contactInfo: "james.wilson@company.com" },
];

const defaultDrillSchedule: DrillSchedule[] = [
  { id: "d1", name: "Q1 Rollback Drill", scheduledDate: "2026-02-15", status: "scheduled", participants: ["Migration Team", "IT Operations", "Security"], notes: "Full rollback simulation" },
  { id: "d2", name: "Pre-Migration Rehearsal", scheduledDate: "2026-01-20", status: "completed", participants: ["All Teams"], notes: "Completed successfully, minor timing adjustments needed" },
  { id: "d3", name: "Communication Test", scheduledDate: "2026-03-01", status: "scheduled", participants: ["Communications", "Stakeholders"], notes: "Test notification workflows" },
];

const defaultTestLogs: TestLog[] = [
  { id: "t1", testName: "Full System Rollback Test", executedDate: "2026-01-15", result: "passed", issues: [], duration: "3h 45m" },
  { id: "t2", testName: "Data Integrity Verification", executedDate: "2026-01-18", result: "passed", issues: [], duration: "1h 30m" },
  { id: "t3", testName: "User Access Restoration", executedDate: "2026-01-20", result: "partial", issues: ["2 user groups had delayed restoration"], duration: "45m" },
  { id: "t4", testName: "Communication Flow Test", executedDate: "2026-01-22", result: "passed", issues: [], duration: "30m" },
];

const defaultIssues: Issue[] = [
  { id: "i1", title: "User group sync delay", severity: "minor", status: "resolved", assignee: "James Wilson", description: "Some AD groups take longer to sync during rollback" },
  { id: "i2", title: "Data refresh timing", severity: "major", status: "in-progress", assignee: "Data Team", description: "Need to optimize refresh schedule restoration" },
];

const defaultLessonsLearned: LessonLearned[] = [
  { id: "l1", title: "Pre-stage Qlik environment", category: "Preparation", description: "Keep Qlik environment warm during migration period", recommendation: "Maintain minimum capacity at 25% during migration", dateLogged: "2026-01-15" },
  { id: "l2", title: "Improve communication templates", category: "Communication", description: "Initial templates lacked specific timing information", recommendation: "Include estimated restoration times in all templates", dateLogged: "2026-01-20" },
  { id: "l3", title: "Parallel testing approach", category: "Testing", description: "Sequential testing was too slow", recommendation: "Run verification tests in parallel where possible", dateLogged: "2026-01-22" },
];

const communicationTemplates = [
  { id: "ct1", name: "Initial Notification", subject: "System Migration Rollback Initiated", audience: "All Users" },
  { id: "ct2", name: "Progress Update", subject: "Rollback Status Update", audience: "Stakeholders" },
  { id: "ct3", name: "All-Clear Notification", subject: "System Access Restored - Rollback Complete", audience: "All Users" },
  { id: "ct4", name: "Executive Summary", subject: "Rollback Incident Summary", audience: "Executive Team" },
];

const dataConsiderations = [
  { id: "dc1", area: "Transaction Data", consideration: "Identify transactions entered during Power BI period", mitigation: "Export and reconcile after rollback" },
  { id: "dc2", area: "User Preferences", consideration: "Bookmarks and favorites may be lost", mitigation: "Document user customizations before migration" },
  { id: "dc3", area: "Security Rules", consideration: "RLS rules may need re-application", mitigation: "Maintain backup of all security configurations" },
  { id: "dc4", area: "Scheduled Refreshes", consideration: "Refresh schedules need restoration", mitigation: "Keep QMC task export up to date" },
];

const successCriteria = [
  { id: "sc1", criterion: "All critical reports accessible", target: "100%", current: "100%", status: "met" },
  { id: "sc2", criterion: "Data accuracy verified", target: "99.9%", current: "99.95%", status: "met" },
  { id: "sc3", criterion: "User access restored", target: "100%", current: "98%", status: "partial" },
  { id: "sc4", criterion: "Rollback completed within SLA", target: "< 4 hours", current: "3h 45m", status: "met" },
  { id: "sc5", criterion: "Zero data loss", target: "0 records", current: "0 records", status: "met" },
];

function getSeverityColor(severity: "critical" | "major" | "minor") {
  switch (severity) {
    case "critical": return "bg-red-500/10 text-red-600 border-red-500/20";
    case "major": return "bg-orange-500/10 text-orange-600 border-orange-500/20";
    case "minor": return "bg-yellow-500/10 text-yellow-600 border-yellow-500/20";
  }
}

function getPhaseColor(phase: string) {
  switch (phase) {
    case "Initiation": return "bg-blue-500/10 text-blue-600";
    case "Authorization": return "bg-purple-500/10 text-purple-600";
    case "Communication": return "bg-green-500/10 text-green-600";
    case "Execution": return "bg-orange-500/10 text-orange-600";
    case "Verification": return "bg-cyan-500/10 text-cyan-600";
    case "Closure": return "bg-gray-500/10 text-gray-600";
    default: return "bg-gray-500/10 text-gray-600";
  }
}

function getStatusColor(status: string) {
  switch (status) {
    case "scheduled": return "bg-blue-500/10 text-blue-600";
    case "completed": return "bg-green-500/10 text-green-600";
    case "cancelled": return "bg-gray-500/10 text-gray-600";
    case "passed": return "bg-green-500/10 text-green-600";
    case "failed": return "bg-red-500/10 text-red-600";
    case "partial": return "bg-yellow-500/10 text-yellow-600";
    case "open": return "bg-red-500/10 text-red-600";
    case "in-progress": return "bg-blue-500/10 text-blue-600";
    case "resolved": return "bg-green-500/10 text-green-600";
    case "met": return "bg-green-500/10 text-green-600";
    default: return "bg-gray-500/10 text-gray-600";
  }
}

export default function RollbackGovernance() {
  const [steps, setSteps] = useState(defaultRollbackSteps);
  const [activeTab, setActiveTab] = useState("plan");

  const completedSteps = steps.filter(s => s.completed).length;
  const totalSteps = steps.length;
  const progressPercentage = Math.round((completedSteps / totalSteps) * 100);

  const totalEstimatedTime = steps.reduce((acc, step) => {
    const match = step.estimatedTime.match(/(\d+)/);
    if (match) {
      const value = parseInt(match[1]);
      if (step.estimatedTime.includes("hour")) return acc + value * 60;
      return acc + value;
    }
    return acc;
  }, 0);

  const toggleStepCompletion = (stepId: string) => {
    setSteps(steps.map(s =>
      s.id === stepId ? { ...s, completed: !s.completed } : s
    ));
  };

  const handleGenerateDocumentation = () => {
    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1000px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1e40af; border-bottom: 3px solid #3b82f6; padding-bottom: 10px;">Rollback Governance Documentation</h1>
        <p style="color: #666;">Generated on ${new Date().toLocaleDateString()}</p>
        
        <div style="background: #eff6ff; border: 2px solid #93c5fd; border-radius: 8px; padding: 20px; margin: 30px 0;">
          <h2 style="color: #1e40af; margin: 0 0 10px 0;">Governance Framework</h2>
          <p style="margin: 0; color: #1e3a8a;">This document outlines the governance framework for managing rollback procedures during migration.</p>
        </div>

        <h2 style="color: #1e40af; margin-top: 40px;">Trigger Conditions</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #dbeafe;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Category</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Condition</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Severity</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Owner</th>
            </tr>
          </thead>
          <tbody>
            ${defaultTriggerConditions.map(t => `
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px;">${t.category}</td>
                <td style="padding: 12px;">${t.condition}</td>
                <td style="padding: 12px;"><span style="color: ${t.severity === 'critical' ? '#dc2626' : t.severity === 'major' ? '#ea580c' : '#ca8a04'}; font-weight: bold;">${t.severity.toUpperCase()}</span></td>
                <td style="padding: 12px;">${t.owner}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <h2 style="color: #1e40af; margin-top: 40px;">Rollback Procedure</h2>
        ${["Initiation", "Authorization", "Communication", "Execution", "Verification", "Closure"].map(phase => `
          <h3 style="color: #1e3a8a; margin-top: 30px;">${phase} Phase</h3>
          ${steps.filter(s => s.phase === phase).map(step => `
            <div style="background: #f8fafc; padding: 15px; border-radius: 8px; margin: 10px 0; border-left: 4px solid #3b82f6;">
              <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                <strong>Step ${step.order}: ${step.action}</strong>
                <span style="color: #666;">${step.estimatedTime}</span>
              </div>
              <div style="color: #666; font-size: 14px;">Responsible: ${step.responsible}</div>
            </div>
          `).join("")}
        `).join("")}

        <h2 style="color: #1e40af; margin-top: 40px;">Responsibility Matrix</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #dbeafe;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Role</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Name</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Responsibilities</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #93c5fd;">Contact</th>
            </tr>
          </thead>
          <tbody>
            ${defaultResponsibilities.map(r => `
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 12px;">${r.role}</td>
                <td style="padding: 12px;">${r.name}</td>
                <td style="padding: 12px;">${r.responsibilities.join(", ")}</td>
                <td style="padding: 12px;">${r.contactInfo}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <div style="margin-top: 40px; text-align: center; color: #9ca3af; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "rollback-governance-documentation.html");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Shield className="h-8 w-8 text-blue-500" />
            Rollback Governance Workflow
          </h1>
          <p className="text-muted-foreground mt-1">
            Manage rollback procedures and governance during migration
          </p>
        </div>
        <Button onClick={handleGenerateDocumentation} className="bg-blue-500 hover:bg-blue-600" data-testid="button-generate-documentation">
          <Download className="mr-2 h-4 w-4" />
          Generate Documentation
        </Button>
      </div>

      <Card className="border-blue-200 bg-blue-500/10 dark:border-blue-800">
        <CardContent className="pt-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-900/50">
              <Shield className="h-6 w-6 text-blue-600" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-blue-800 dark:text-blue-200">Governance Framework</h3>
              <p className="text-sm text-blue-700 dark:text-blue-300">
                This tool provides a comprehensive framework for managing rollback procedures, including trigger conditions,
                execution workflows, testing schedules, and documentation templates.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                <AlertTriangle className="h-6 w-6 text-blue-500" />
              </div>
              <div>
                <div className="text-2xl font-bold" data-testid="text-trigger-count">{defaultTriggerConditions.length}</div>
                <div className="text-sm text-muted-foreground">Trigger Conditions</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                <ClipboardList className="h-6 w-6 text-blue-500" />
              </div>
              <div>
                <div className="text-2xl font-bold" data-testid="text-step-count">{totalSteps}</div>
                <div className="text-sm text-muted-foreground">Procedure Steps</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                <Clock className="h-6 w-6 text-blue-500" />
              </div>
              <div>
                <div className="text-2xl font-bold" data-testid="text-estimated-time">~{Math.round(totalEstimatedTime / 60)}h {totalEstimatedTime % 60}m</div>
                <div className="text-sm text-muted-foreground">Est. Duration</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                <Users className="h-6 w-6 text-blue-500" />
              </div>
              <div>
                <div className="text-2xl font-bold" data-testid="text-responsibility-count">{defaultResponsibilities.length}</div>
                <div className="text-sm text-muted-foreground">Team Members</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="plan" data-testid="tab-plan">
            <FileText className="mr-2 h-4 w-4" />
            Rollback Plan
          </TabsTrigger>
          <TabsTrigger value="execution" data-testid="tab-execution">
            <Play className="mr-2 h-4 w-4" />
            Execution
          </TabsTrigger>
          <TabsTrigger value="testing" data-testid="tab-testing">
            <TestTube className="mr-2 h-4 w-4" />
            Testing & Validation
          </TabsTrigger>
          <TabsTrigger value="documentation" data-testid="tab-documentation">
            <BookOpen className="mr-2 h-4 w-4" />
            Documentation
          </TabsTrigger>
        </TabsList>

        <TabsContent value="plan" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-blue-500" />
                  Rollback Trigger Conditions
                </CardTitle>
                <CardDescription>Conditions that warrant initiating a rollback</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <div className="space-y-3">
                    {defaultTriggerConditions.map((trigger) => (
                      <div
                        key={trigger.id}
                        className="p-4 rounded-lg border hover-elevate"
                        data-testid={`trigger-condition-${trigger.id}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{trigger.category}</span>
                              <Badge className={getSeverityColor(trigger.severity)}>
                                {trigger.severity.toUpperCase()}
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground mt-1">{trigger.condition}</p>
                            <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                              <span>Threshold: {trigger.threshold}</span>
                              <span>Owner: {trigger.owner}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 text-blue-500" />
                  Step-by-Step Procedure
                </CardTitle>
                <CardDescription>Rollback execution workflow</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <div className="space-y-2">
                    {["Initiation", "Authorization", "Communication", "Execution", "Verification", "Closure"].map((phase) => (
                      <div key={phase} className="mb-4">
                        <Badge className={`${getPhaseColor(phase)} mb-2`}>{phase}</Badge>
                        <div className="space-y-2 pl-2">
                          {steps.filter(s => s.phase === phase).map((step) => (
                            <div key={step.id} className="flex items-center gap-3 text-sm" data-testid={`step-${step.id}`}>
                              <span className="text-muted-foreground w-6">{step.order}.</span>
                              <span className="flex-1">{step.action}</span>
                              <span className="text-xs text-muted-foreground">{step.estimatedTime}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-blue-500" />
                  Data Rollback Considerations
                </CardTitle>
                <CardDescription>Key data considerations during rollback</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Area</TableHead>
                      <TableHead>Consideration</TableHead>
                      <TableHead>Mitigation</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dataConsiderations.map((item) => (
                      <TableRow key={item.id} data-testid={`data-consideration-${item.id}`}>
                        <TableCell className="font-medium">{item.area}</TableCell>
                        <TableCell className="text-sm">{item.consideration}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{item.mitigation}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-blue-500" />
                  Communication Templates
                </CardTitle>
                <CardDescription>Pre-defined notification templates</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {communicationTemplates.map((template) => (
                    <div
                      key={template.id}
                      className="flex items-center justify-between p-3 rounded-lg border hover-elevate"
                      data-testid={`comm-template-${template.id}`}
                    >
                      <div>
                        <div className="font-medium">{template.name}</div>
                        <div className="text-sm text-muted-foreground">{template.subject}</div>
                      </div>
                      <Badge variant="outline">{template.audience}</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-blue-500" />
                Responsibility Matrix
              </CardTitle>
              <CardDescription>Team roles and responsibilities during rollback</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Role</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Responsibilities</TableHead>
                    <TableHead>Contact</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {defaultResponsibilities.map((item) => (
                    <TableRow key={item.id} data-testid={`responsibility-${item.id}`}>
                      <TableCell className="font-medium">{item.role}</TableCell>
                      <TableCell>{item.name}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {item.responsibilities.map((resp, idx) => (
                            <Badge key={idx} variant="outline" className="text-xs">{resp}</Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{item.contactInfo}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="execution" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Play className="h-5 w-5 text-blue-500" />
                    Rollback Execution Progress
                  </CardTitle>
                  <CardDescription>Track step completion during rollback</CardDescription>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold text-blue-500" data-testid="text-progress-percentage">{progressPercentage}%</div>
                  <div className="text-sm text-muted-foreground">{completedSteps} of {totalSteps} steps</div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Progress value={progressPercentage} className="h-3 mb-6" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-blue-500" />
                Interactive Rollback Checklist
              </CardTitle>
              <CardDescription>Check off steps as they are completed</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-4">
                  {["Initiation", "Authorization", "Communication", "Execution", "Verification", "Closure"].map((phase) => {
                    const phaseSteps = steps.filter(s => s.phase === phase);
                    const phaseCompleted = phaseSteps.filter(s => s.completed).length;
                    return (
                      <div key={phase} className="space-y-3">
                        <div className="flex items-center justify-between">
                          <Badge className={`${getPhaseColor(phase)}`}>{phase}</Badge>
                          <span className="text-sm text-muted-foreground">{phaseCompleted}/{phaseSteps.length} complete</span>
                        </div>
                        <div className="space-y-2 pl-2">
                          {phaseSteps.map((step) => {
                            const hasDependencies = step.dependencies.length > 0;
                            const dependenciesMet = step.dependencies.every(depId =>
                              steps.find(s => s.id === depId)?.completed
                            );
                            const isDisabled = hasDependencies && !dependenciesMet && !step.completed;

                            return (
                              <div
                                key={step.id}
                                className={`flex items-start gap-3 p-3 rounded-lg border ${step.completed ? 'bg-green-500/5 border-green-500/20' : ''} ${isDisabled ? 'opacity-50' : ''}`}
                                data-testid={`execution-step-${step.id}`}
                              >
                                <Checkbox
                                  checked={step.completed}
                                  onCheckedChange={() => toggleStepCompletion(step.id)}
                                  disabled={isDisabled}
                                  data-testid={`checkbox-step-${step.id}`}
                                />
                                <div className="flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm text-muted-foreground">Step {step.order}</span>
                                    {step.completed && <CheckCircle className="h-4 w-4 text-green-500" />}
                                  </div>
                                  <div className={`font-medium ${step.completed ? 'line-through text-muted-foreground' : ''}`}>
                                    {step.action}
                                  </div>
                                  <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                                    <span className="flex items-center gap-1">
                                      <Users className="h-3 w-3" />
                                      {step.responsible}
                                    </span>
                                    <span className="flex items-center gap-1">
                                      <Clock className="h-3 w-3" />
                                      {step.estimatedTime}
                                    </span>
                                    {step.dependencies.length > 0 && (
                                      <span className="flex items-center gap-1">
                                        <ArrowRight className="h-3 w-3" />
                                        Depends on: {step.dependencies.map(d => {
                                          const depStep = steps.find(s => s.id === d);
                                          return depStep ? `Step ${depStep.order}` : d;
                                        }).join(", ")}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="testing" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Calendar className="h-5 w-5 text-blue-500" />
                  Rollback Drill Schedule
                </CardTitle>
                <CardDescription>Scheduled rollback drills and rehearsals</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {defaultDrillSchedule.map((drill) => (
                    <div
                      key={drill.id}
                      className="p-4 rounded-lg border hover-elevate"
                      data-testid={`drill-${drill.id}`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">{drill.name}</span>
                        <Badge className={getStatusColor(drill.status)}>{drill.status}</Badge>
                      </div>
                      <div className="text-sm text-muted-foreground mb-2">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {drill.scheduledDate}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1 mb-2">
                        {drill.participants.map((p, idx) => (
                          <Badge key={idx} variant="outline" className="text-xs">{p}</Badge>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">{drill.notes}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5 text-blue-500" />
                  Success Criteria
                </CardTitle>
                <CardDescription>Rollback validation criteria</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {successCriteria.map((criteria) => (
                    <div
                      key={criteria.id}
                      className="flex items-center justify-between p-3 rounded-lg border"
                      data-testid={`criteria-${criteria.id}`}
                    >
                      <div className="flex-1">
                        <div className="font-medium">{criteria.criterion}</div>
                        <div className="text-sm text-muted-foreground">
                          Target: {criteria.target} | Current: {criteria.current}
                        </div>
                      </div>
                      <Badge className={getStatusColor(criteria.status)}>
                        {criteria.status === "met" ? "Met" : "Partial"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCheck className="h-5 w-5 text-blue-500" />
                Test Execution Log
              </CardTitle>
              <CardDescription>Record of rollback tests and results</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Test Name</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Duration</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead>Issues</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {defaultTestLogs.map((test) => (
                    <TableRow key={test.id} data-testid={`test-log-${test.id}`}>
                      <TableCell className="font-medium">{test.testName}</TableCell>
                      <TableCell>{test.executedDate}</TableCell>
                      <TableCell>{test.duration}</TableCell>
                      <TableCell>
                        <Badge className={getStatusColor(test.result)}>
                          {test.result.toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {test.issues.length > 0 ? test.issues.join(", ") : "None"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bug className="h-5 w-5 text-blue-500" />
                  Issue Tracking
                </CardTitle>
                <CardDescription>Issues identified during testing</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {defaultIssues.map((issue) => (
                    <div
                      key={issue.id}
                      className="p-4 rounded-lg border hover-elevate"
                      data-testid={`issue-${issue.id}`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">{issue.title}</span>
                        <div className="flex gap-2">
                          <Badge className={getSeverityColor(issue.severity)}>{issue.severity}</Badge>
                          <Badge className={getStatusColor(issue.status)}>{issue.status}</Badge>
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground">{issue.description}</p>
                      <div className="text-xs text-muted-foreground mt-2">
                        Assignee: {issue.assignee}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lightbulb className="h-5 w-5 text-blue-500" />
                  Lessons Learned
                </CardTitle>
                <CardDescription>Insights from rollback exercises</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <div className="space-y-3">
                    {defaultLessonsLearned.map((lesson) => (
                      <div
                        key={lesson.id}
                        className="p-4 rounded-lg border hover-elevate"
                        data-testid={`lesson-${lesson.id}`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="font-medium">{lesson.title}</span>
                          <Badge variant="outline">{lesson.category}</Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">{lesson.description}</p>
                        <div className="text-sm bg-blue-500/5 p-2 rounded">
                          <span className="font-medium text-blue-600">Recommendation:</span> {lesson.recommendation}
                        </div>
                        <div className="text-xs text-muted-foreground mt-2">Logged: {lesson.dateLogged}</div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="documentation" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-blue-500" />
                  Rollback Plan Template
                </CardTitle>
                <CardDescription>Standard template for rollback documentation</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border bg-muted/50">
                    <h4 className="font-medium mb-2">1. Executive Summary</h4>
                    <p className="text-sm text-muted-foreground">Brief overview of the rollback plan purpose and scope.</p>
                  </div>
                  <div className="p-4 rounded-lg border bg-muted/50">
                    <h4 className="font-medium mb-2">2. Trigger Conditions</h4>
                    <p className="text-sm text-muted-foreground">Documented conditions that warrant rollback initiation.</p>
                  </div>
                  <div className="p-4 rounded-lg border bg-muted/50">
                    <h4 className="font-medium mb-2">3. Rollback Procedure</h4>
                    <p className="text-sm text-muted-foreground">Step-by-step instructions for executing rollback.</p>
                  </div>
                  <div className="p-4 rounded-lg border bg-muted/50">
                    <h4 className="font-medium mb-2">4. Communication Plan</h4>
                    <p className="text-sm text-muted-foreground">Notification templates and stakeholder contact list.</p>
                  </div>
                  <div className="p-4 rounded-lg border bg-muted/50">
                    <h4 className="font-medium mb-2">5. Verification Checklist</h4>
                    <p className="text-sm text-muted-foreground">Criteria for confirming successful rollback.</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <RotateCcw className="h-5 w-5 text-blue-500" />
                  Post-Rollback Procedures
                </CardTitle>
                <CardDescription>Actions to take after rollback completion</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-start gap-3 p-3 rounded-lg border" data-testid="post-rollback-1">
                    <Circle className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <div className="font-medium">Incident Documentation</div>
                      <p className="text-sm text-muted-foreground">Document all events leading to and during rollback</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg border" data-testid="post-rollback-2">
                    <Circle className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <div className="font-medium">Root Cause Analysis</div>
                      <p className="text-sm text-muted-foreground">Conduct thorough analysis of rollback triggers</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg border" data-testid="post-rollback-3">
                    <Circle className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <div className="font-medium">Stakeholder Debrief</div>
                      <p className="text-sm text-muted-foreground">Review incident with all stakeholders</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg border" data-testid="post-rollback-4">
                    <Circle className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <div className="font-medium">Plan Updates</div>
                      <p className="text-sm text-muted-foreground">Update migration and rollback plans with lessons learned</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg border" data-testid="post-rollback-5">
                    <Circle className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <div className="font-medium">Re-migration Planning</div>
                      <p className="text-sm text-muted-foreground">Develop revised approach for next migration attempt</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5 text-blue-500" />
                Root Cause Analysis Template
              </CardTitle>
              <CardDescription>Framework for analyzing rollback incidents</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="incident-summary">Incident Summary</Label>
                    <Textarea
                      id="incident-summary"
                      placeholder="Brief description of the incident that triggered rollback..."
                      className="mt-1"
                      data-testid="textarea-incident-summary"
                    />
                  </div>
                  <div>
                    <Label htmlFor="immediate-cause">Immediate Cause</Label>
                    <Textarea
                      id="immediate-cause"
                      placeholder="What directly caused the trigger condition..."
                      className="mt-1"
                      data-testid="textarea-immediate-cause"
                    />
                  </div>
                </div>
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="root-cause">Root Cause</Label>
                    <Textarea
                      id="root-cause"
                      placeholder="Underlying cause that led to the immediate cause..."
                      className="mt-1"
                      data-testid="textarea-root-cause"
                    />
                  </div>
                  <div>
                    <Label htmlFor="corrective-actions">Corrective Actions</Label>
                    <Textarea
                      id="corrective-actions"
                      placeholder="Actions to prevent recurrence..."
                      className="mt-1"
                      data-testid="textarea-corrective-actions"
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="h-5 w-5 text-blue-500" />
                Stakeholder Notification Templates
              </CardTitle>
              <CardDescription>Pre-defined communication templates</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                {communicationTemplates.map((template) => (
                  <div
                    key={template.id}
                    className="p-4 rounded-lg border hover-elevate"
                    data-testid={`doc-template-${template.id}`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-medium">{template.name}</span>
                      <Badge variant="outline">{template.audience}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-3">Subject: {template.subject}</p>
                    <Button variant="outline" size="sm" data-testid={`button-view-template-${template.id}`}>
                      View Template
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border-blue-200 bg-blue-500/5">
            <CardContent className="pt-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                    <Download className="h-6 w-6 text-blue-500" />
                  </div>
                  <div>
                    <h3 className="font-semibold">Generate Complete Documentation</h3>
                    <p className="text-sm text-muted-foreground">
                      Export all rollback governance documentation as a comprehensive HTML report
                    </p>
                  </div>
                </div>
                <Button onClick={handleGenerateDocumentation} className="bg-blue-500 hover:bg-blue-600" data-testid="button-generate-docs-footer">
                  <Download className="mr-2 h-4 w-4" />
                  Generate Documentation
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
