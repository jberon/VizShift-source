import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { RollbackPlanBuildResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  RotateCcw,
  Download,
  AlertTriangle,
  CheckCircle,
  Clock,
  Users,
  Shield,
  FileText,
  Bell,
  ArrowRight,
  Zap,
  Database,
  Server,
  Mail,
  Phone,
} from "lucide-react";
import { exportToHTML, exportToMarkdown } from "@/lib/exportUtils";

interface RollbackTrigger {
  id: string;
  category: string;
  trigger: string;
  severity: "critical" | "major" | "minor";
  threshold: string;
  autoRollback: boolean;
}

interface RollbackStep {
  id: string;
  order: number;
  phase: string;
  action: string;
  responsible: string;
  duration: string;
  dependencies: string[];
  verification: string;
}

interface StakeholderContact {
  id: string;
  name: string;
  role: string;
  department: string;
  email: string;
  phone: string;
  notifyOn: string[];
}

const defaultTriggers: RollbackTrigger[] = [
  { id: "t1", category: "Data Integrity", trigger: "Data discrepancy > 1% between source and target", severity: "critical", threshold: "1%", autoRollback: true },
  { id: "t2", category: "Performance", trigger: "Report load time > 300% of baseline", severity: "major", threshold: "300%", autoRollback: false },
  { id: "t3", category: "Availability", trigger: "Power BI Service unavailable > 30 minutes", severity: "critical", threshold: "30 min", autoRollback: true },
  { id: "t4", category: "User Access", trigger: "More than 20% of users unable to access reports", severity: "critical", threshold: "20%", autoRollback: true },
  { id: "t5", category: "Data Refresh", trigger: "Scheduled refresh failures > 3 consecutive", severity: "major", threshold: "3 failures", autoRollback: false },
  { id: "t6", category: "Security", trigger: "RLS bypass or unauthorized data access detected", severity: "critical", threshold: "Any incident", autoRollback: true },
  { id: "t7", category: "Business Process", trigger: "Critical business report unavailable", severity: "major", threshold: "Any critical report", autoRollback: false },
  { id: "t8", category: "Integration", trigger: "API or gateway failures affecting > 50% of data sources", severity: "critical", threshold: "50%", autoRollback: true },
];

const defaultSteps: RollbackStep[] = [
  { id: "s1", order: 1, phase: "Detection", action: "Confirm rollback trigger condition met", responsible: "Migration Lead", duration: "5 min", dependencies: [], verification: "Document incident details and timestamp" },
  { id: "s2", order: 2, phase: "Detection", action: "Assess severity and impact scope", responsible: "Technical Lead", duration: "10 min", dependencies: ["s1"], verification: "Complete impact assessment checklist" },
  { id: "s3", order: 3, phase: "Authorization", action: "Notify executive sponsor and obtain rollback approval", responsible: "Migration Lead", duration: "15 min", dependencies: ["s2"], verification: "Written approval received" },
  { id: "s4", order: 4, phase: "Authorization", action: "Activate incident response team", responsible: "IT Operations", duration: "5 min", dependencies: ["s3"], verification: "All team members acknowledged" },
  { id: "s5", order: 5, phase: "Communication", action: "Send initial notification to affected users", responsible: "Communications Lead", duration: "10 min", dependencies: ["s4"], verification: "Notification sent via email/Teams" },
  { id: "s6", order: 6, phase: "Execution", action: "Redirect users to Qlik environment", responsible: "IT Operations", duration: "15 min", dependencies: ["s5"], verification: "URL redirects active and tested" },
  { id: "s7", order: 7, phase: "Execution", action: "Restore Qlik server to full capacity", responsible: "Infrastructure Team", duration: "30 min", dependencies: ["s6"], verification: "All Qlik services running" },
  { id: "s8", order: 8, phase: "Execution", action: "Verify data refresh schedules active in Qlik", responsible: "Data Team", duration: "20 min", dependencies: ["s7"], verification: "Refresh logs show successful execution" },
  { id: "s9", order: 9, phase: "Execution", action: "Re-enable Qlik user access permissions", responsible: "Security Team", duration: "15 min", dependencies: ["s7"], verification: "User access audit completed" },
  { id: "s10", order: 10, phase: "Verification", action: "Validate critical reports are accessible", responsible: "QA Team", duration: "30 min", dependencies: ["s8", "s9"], verification: "All critical reports tested" },
  { id: "s11", order: 11, phase: "Verification", action: "Confirm data accuracy in rolled-back environment", responsible: "Data Team", duration: "45 min", dependencies: ["s10"], verification: "Data validation script passed" },
  { id: "s12", order: 12, phase: "Communication", action: "Send all-clear notification to users", responsible: "Communications Lead", duration: "10 min", dependencies: ["s11"], verification: "Notification sent and confirmed" },
  { id: "s13", order: 13, phase: "Post-Rollback", action: "Conduct root cause analysis", responsible: "Technical Lead", duration: "2 hours", dependencies: ["s12"], verification: "RCA document completed" },
  { id: "s14", order: 14, phase: "Post-Rollback", action: "Update migration plan with lessons learned", responsible: "Migration Lead", duration: "1 hour", dependencies: ["s13"], verification: "Plan updated and reviewed" },
];

const defaultContacts: StakeholderContact[] = [
  { id: "c1", name: "Sarah Chen", role: "Executive Sponsor", department: "Executive", email: "sarah.chen@company.com", phone: "(555) 100-0001", notifyOn: ["Authorization Required", "Rollback Complete"] },
  { id: "c2", name: "Michael Roberts", role: "Migration Lead", department: "IT", email: "michael.roberts@company.com", phone: "(555) 100-0002", notifyOn: ["Trigger Detected", "Authorization Required", "Rollback Started", "Rollback Complete"] },
  { id: "c3", name: "Jennifer Walsh", role: "Technical Lead", department: "IT", email: "jennifer.walsh@company.com", phone: "(555) 100-0003", notifyOn: ["Trigger Detected", "Rollback Started", "Verification Required"] },
  { id: "c4", name: "David Kim", role: "Infrastructure Lead", department: "IT Operations", email: "david.kim@company.com", phone: "(555) 100-0004", notifyOn: ["Rollback Started", "System Restore Required"] },
  { id: "c5", name: "Patricia Moore", role: "Communications Lead", department: "Corporate Comms", email: "patricia.moore@company.com", phone: "(555) 100-0005", notifyOn: ["User Notification Required", "Rollback Complete"] },
  { id: "c6", name: "James Wilson", role: "Security Lead", department: "Information Security", email: "james.wilson@company.com", phone: "(555) 100-0006", notifyOn: ["Security Incident", "Access Restoration Required"] },
  { id: "c7", name: "Help Desk", role: "User Support", department: "IT Support", email: "helpdesk@company.com", phone: "(555) 100-0000", notifyOn: ["Rollback Started", "Rollback Complete", "User Notification Required"] },
];

function getSeverityColor(severity: "critical" | "major" | "minor") {
  switch (severity) {
    case "critical": return "text-red-600 bg-red-100 dark:bg-red-900/30";
    case "major": return "text-orange-600 bg-orange-100 dark:bg-orange-900/30";
    case "minor": return "text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30";
  }
}

function getPhaseColor(phase: string) {
  switch (phase) {
    case "Detection": return "bg-blue-100 text-blue-700 dark:bg-blue-900/30";
    case "Authorization": return "bg-purple-100 text-purple-700 dark:bg-purple-900/30";
    case "Communication": return "bg-green-100 text-green-700 dark:bg-green-900/30";
    case "Execution": return "bg-orange-100 text-orange-700 dark:bg-orange-900/30";
    case "Verification": return "bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30";
    case "Post-Rollback": return "bg-gray-100 text-gray-700 dark:bg-gray-900/30";
    default: return "bg-gray-100 text-gray-700";
  }
}

export default function RollbackPlanGenerator() {
  const [projectName, setProjectName] = useState("Qlik to Power BI Migration");
  const [triggers, setTriggers] = useState(defaultTriggers);
  const [steps] = useState(defaultSteps);
  const [contacts] = useState(defaultContacts);

  const [serverPlan, setServerPlan] = useState<RollbackPlanBuildResult | null>(null);

  const buildMutation = useMutation({
    mutationFn: async (payload: { projectName: string; triggers: typeof triggers; steps: typeof steps; contacts: typeof contacts }): Promise<RollbackPlanBuildResult> => {
      const res = await apiRequest("POST", "/api/analytics/rollback-plan-build", payload);
      return (await res.json()) as RollbackPlanBuildResult;
    },
    onSuccess: (data) => setServerPlan(data),
  });

  useEffect(() => {
    buildMutation.mutate({ projectName, triggers, steps, contacts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectName, triggers]);

  const totalDuration = serverPlan?.summary.estimatedDurationMinutes ?? steps.reduce((acc, step) => {
    const match = step.duration.match(/(\d+)/);
    if (match) {
      const value = parseInt(match[1]);
      if (step.duration.includes("hour")) return acc + value * 60;
      return acc + value;
    }
    return acc;
  }, 0);

  const toggleAutoRollback = (triggerId: string) => {
    setTriggers(triggers.map(t => 
      t.id === triggerId ? { ...t, autoRollback: !t.autoRollback } : t
    ));
  };

  const handleExportHTML = () => {
    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1000px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #c53030; padding-bottom: 10px;">Rollback Plan: ${projectName}</h1>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="background: #fff5f5; border: 2px solid #fc8181; border-radius: 8px; padding: 20px; margin: 30px 0;">
          <h2 style="color: #c53030; margin: 0 0 10px 0;">EMERGENCY ROLLBACK PLAN</h2>
          <p style="margin: 0; color: #742a2a;">This document outlines the procedures for rolling back from Power BI to Qlik in the event of critical issues during or after migration.</p>
        </div>

        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: #ebf8ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #2b6cb0;">${triggers.length}</div>
            <div style="color: #666;">Defined Triggers</div>
          </div>
          <div style="background: #f0fff4; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #276749;">${steps.length}</div>
            <div style="color: #666;">Rollback Steps</div>
          </div>
          <div style="background: #faf5ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #6b46c1;">~${Math.round(totalDuration / 60)}h ${totalDuration % 60}m</div>
            <div style="color: #666;">Est. Duration</div>
          </div>
        </div>

        <h2 style="color: #1a365d; margin-top: 40px;">Rollback Triggers</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Category</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Trigger Condition</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Severity</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Threshold</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Auto</th>
            </tr>
          </thead>
          <tbody>
            ${triggers.map(t => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${t.category}</td>
                <td style="padding: 12px;">${t.trigger}</td>
                <td style="padding: 12px;"><span style="color: ${t.severity === 'critical' ? '#c53030' : t.severity === 'major' ? '#dd6b20' : '#d69e2e'}; font-weight: bold;">${t.severity.toUpperCase()}</span></td>
                <td style="padding: 12px;">${t.threshold}</td>
                <td style="padding: 12px;">${t.autoRollback ? 'Yes' : 'No'}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <h2 style="color: #1a365d; margin-top: 40px;">Rollback Procedure</h2>
        ${["Detection", "Authorization", "Communication", "Execution", "Verification", "Post-Rollback"].map(phase => `
          <h3 style="color: #2d3748; margin-top: 30px;">${phase} Phase</h3>
          ${steps.filter(s => s.phase === phase).map(step => `
            <div style="background: #f7fafc; padding: 15px; border-radius: 8px; margin: 10px 0; border-left: 4px solid #3182ce;">
              <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                <strong>Step ${step.order}: ${step.action}</strong>
                <span style="color: #666;">${step.duration}</span>
              </div>
              <div style="color: #666; font-size: 14px;">
                <span>Responsible: ${step.responsible}</span> | 
                <span>Verification: ${step.verification}</span>
              </div>
            </div>
          `).join("")}
        `).join("")}

        <h2 style="color: #1a365d; margin-top: 40px;">Emergency Contacts</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Name</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Role</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Email</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Phone</th>
            </tr>
          </thead>
          <tbody>
            ${contacts.map(c => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${c.name}</td>
                <td style="padding: 12px;">${c.role}</td>
                <td style="padding: 12px;">${c.email}</td>
                <td style="padding: 12px;">${c.phone}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <div style="margin-top: 40px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "rollback-plan.html");
  };

  const handleExportMarkdown = () => {
    const content = `# Rollback Plan: ${projectName}

Generated by VizShift on ${new Date().toLocaleDateString()}

---

## EMERGENCY ROLLBACK PLAN

This document outlines the procedures for rolling back from Power BI to Qlik in the event of critical issues during or after migration.

### Summary
- **Defined Triggers:** ${triggers.length}
- **Rollback Steps:** ${steps.length}
- **Estimated Duration:** ~${Math.round(totalDuration / 60)}h ${totalDuration % 60}m

---

## Rollback Triggers

| Category | Trigger Condition | Severity | Threshold | Auto |
|----------|-------------------|----------|-----------|------|
${triggers.map(t => `| ${t.category} | ${t.trigger} | ${t.severity.toUpperCase()} | ${t.threshold} | ${t.autoRollback ? 'Yes' : 'No'} |`).join('\n')}

---

## Rollback Procedure

${["Detection", "Authorization", "Communication", "Execution", "Verification", "Post-Rollback"].map(phase => `
### ${phase} Phase

${steps.filter(s => s.phase === phase).map(step => `
**Step ${step.order}: ${step.action}**
- Duration: ${step.duration}
- Responsible: ${step.responsible}
- Verification: ${step.verification}
`).join('\n')}`).join('\n')}

---

## Emergency Contacts

| Name | Role | Email | Phone |
|------|------|-------|-------|
${contacts.map(c => `| ${c.name} | ${c.role} | ${c.email} | ${c.phone} |`).join('\n')}

---

*Generated by VizShift Enterprise Migration Platform*
`;

    exportToMarkdown(content, "rollback-plan.md");
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <RotateCcw className="h-8 w-8 text-primary" />
            Rollback Plan Generator
          </h1>
          <p className="text-muted-foreground mt-1">
            Generate comprehensive rollback procedures for risk-averse enterprise migrations
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleExportMarkdown} data-testid="button-export-markdown">
            <FileText className="mr-2 h-4 w-4" />
            Export Markdown
          </Button>
          <Button onClick={handleExportHTML} data-testid="button-export-html">
            <Download className="mr-2 h-4 w-4" />
            Export HTML
          </Button>
        </div>
      </div>

      <Card className="border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-800">
        <CardContent className="pt-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/50">
              <AlertTriangle className="h-6 w-6 text-red-600" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-red-800 dark:text-red-200">Emergency Rollback Plan</h3>
              <p className="text-sm text-red-700 dark:text-red-300">
                This document outlines procedures for rolling back from Power BI to Qlik in case of critical issues.
                Keep this plan accessible to all stakeholders during migration.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-900/30">
                <Zap className="h-6 w-6 text-orange-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{triggers.length}</div>
                <div className="text-sm text-muted-foreground">Rollback Triggers</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-900/30">
                <CheckCircle className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{steps.length}</div>
                <div className="text-sm text-muted-foreground">Procedure Steps</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-100 dark:bg-purple-900/30">
                <Clock className="h-6 w-6 text-purple-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">~{Math.round(totalDuration / 60)}h {totalDuration % 60}m</div>
                <div className="text-sm text-muted-foreground">Est. Duration</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-green-100 dark:bg-green-900/30">
                <Users className="h-6 w-6 text-green-600" />
              </div>
              <div>
                <div className="text-2xl font-bold">{contacts.length}</div>
                <div className="text-sm text-muted-foreground">Contacts</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Project Configuration</CardTitle>
          <CardDescription>Configure your rollback plan settings</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="projectName">Project Name</Label>
              <Input
                id="projectName"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                data-testid="input-project-name"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="triggers" className="space-y-4">
        <TabsList>
          <TabsTrigger value="triggers" data-testid="tab-triggers">
            <AlertTriangle className="mr-2 h-4 w-4" />
            Rollback Triggers
          </TabsTrigger>
          <TabsTrigger value="procedure" data-testid="tab-procedure">
            <CheckCircle className="mr-2 h-4 w-4" />
            Procedure Steps
          </TabsTrigger>
          <TabsTrigger value="contacts" data-testid="tab-contacts">
            <Users className="mr-2 h-4 w-4" />
            Emergency Contacts
          </TabsTrigger>
          <TabsTrigger value="timeline" data-testid="tab-timeline">
            <Clock className="mr-2 h-4 w-4" />
            Timeline View
          </TabsTrigger>
        </TabsList>

        <TabsContent value="triggers">
          <Card>
            <CardHeader>
              <CardTitle>Rollback Trigger Conditions</CardTitle>
              <CardDescription>Define conditions that will trigger a rollback decision</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {triggers.map((trigger) => (
                  <div
                    key={trigger.id}
                    className="flex items-center justify-between p-4 rounded-lg border hover-elevate"
                    data-testid={`trigger-${trigger.id}`}
                  >
                    <div className="flex items-start gap-4">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
                        {trigger.category === "Data Integrity" ? <Database className="h-5 w-5" /> :
                         trigger.category === "Performance" ? <Zap className="h-5 w-5" /> :
                         trigger.category === "Availability" ? <Server className="h-5 w-5" /> :
                         trigger.category === "Security" ? <Shield className="h-5 w-5" /> :
                         <AlertTriangle className="h-5 w-5" />}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{trigger.category}</span>
                          <Badge className={getSeverityColor(trigger.severity)}>
                            {trigger.severity.toUpperCase()}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">{trigger.trigger}</p>
                        <p className="text-xs text-muted-foreground mt-1">Threshold: {trigger.threshold}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        checked={trigger.autoRollback}
                        onCheckedChange={() => toggleAutoRollback(trigger.id)}
                        data-testid={`checkbox-auto-${trigger.id}`}
                      />
                      <Label className="text-sm">Auto-rollback</Label>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="procedure">
          <Card>
            <CardHeader>
              <CardTitle>Rollback Procedure Steps</CardTitle>
              <CardDescription>Step-by-step rollback procedure with responsibilities and verification</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[600px]">
                <div className="space-y-3">
                  {steps.map((step) => (
                    <div
                      key={step.id}
                      className="p-4 rounded-lg border hover-elevate"
                      data-testid={`step-${step.id}`}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex items-start gap-4">
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground text-sm font-bold">
                            {step.order}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <Badge className={getPhaseColor(step.phase)}>{step.phase}</Badge>
                              <span className="font-medium">{step.action}</span>
                            </div>
                            <div className="grid grid-cols-2 gap-4 mt-2 text-sm">
                              <div>
                                <span className="text-muted-foreground">Responsible:</span>{" "}
                                <span className="font-medium">{step.responsible}</span>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Duration:</span>{" "}
                                <span className="font-medium">{step.duration}</span>
                              </div>
                            </div>
                            <div className="mt-2 text-sm">
                              <span className="text-muted-foreground">Verification:</span>{" "}
                              <span>{step.verification}</span>
                            </div>
                            {step.dependencies.length > 0 && (
                              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                                <span>Depends on:</span>
                                {step.dependencies.map((dep, i) => (
                                  <Badge key={i} variant="outline" className="text-xs">
                                    Step {steps.find(s => s.id === dep)?.order}
                                  </Badge>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="contacts">
          <Card>
            <CardHeader>
              <CardTitle>Emergency Contact List</CardTitle>
              <CardDescription>Key stakeholders to notify during rollback events</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                {contacts.map((contact) => (
                  <div
                    key={contact.id}
                    className="p-4 rounded-lg border hover-elevate"
                    data-testid={`contact-${contact.id}`}
                  >
                    <div className="flex items-start gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                        <Users className="h-6 w-6 text-primary" />
                      </div>
                      <div className="flex-1">
                        <div className="font-semibold">{contact.name}</div>
                        <div className="text-sm text-muted-foreground">{contact.role} - {contact.department}</div>
                        <div className="mt-2 space-y-1 text-sm">
                          <div className="flex items-center gap-2">
                            <Mail className="h-3 w-3 text-muted-foreground" />
                            <span>{contact.email}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Phone className="h-3 w-3 text-muted-foreground" />
                            <span>{contact.phone}</span>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {contact.notifyOn.map((event, i) => (
                            <Badge key={i} variant="outline" className="text-xs">
                              <Bell className="h-2 w-2 mr-1" />
                              {event}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="timeline">
          <Card>
            <CardHeader>
              <CardTitle>Rollback Timeline</CardTitle>
              <CardDescription>Visual timeline of the rollback procedure by phase</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                {["Detection", "Authorization", "Communication", "Execution", "Verification", "Post-Rollback"].map((phase) => {
                  const phaseSteps = steps.filter(s => s.phase === phase);
                  const phaseDuration = phaseSteps.reduce((acc, step) => {
                    const match = step.duration.match(/(\d+)/);
                    if (match) {
                      const value = parseInt(match[1]);
                      if (step.duration.includes("hour")) return acc + value * 60;
                      return acc + value;
                    }
                    return acc;
                  }, 0);

                  return (
                    <div key={phase} className="relative" data-testid={`phase-${phase}`}>
                      <div className="flex items-center gap-4 mb-3">
                        <Badge className={getPhaseColor(phase)}>{phase}</Badge>
                        <span className="text-sm text-muted-foreground">
                          {phaseSteps.length} steps | ~{phaseDuration >= 60 ? `${Math.floor(phaseDuration / 60)}h ${phaseDuration % 60}m` : `${phaseDuration}m`}
                        </span>
                      </div>
                      <div className="ml-4 border-l-2 border-muted pl-6 space-y-3">
                        {phaseSteps.map((step) => (
                          <div key={step.id} className="relative">
                            <div className="absolute -left-8 top-1 h-3 w-3 rounded-full bg-primary" />
                            <div className="flex items-center justify-between text-sm">
                              <span>{step.action}</span>
                              <span className="text-muted-foreground">{step.duration}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
