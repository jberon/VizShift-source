import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import {
  Award,
  Shield,
  Star,
  FileText,
  Download,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  Users,
  Settings,
  ArrowRight,
  Copy,
  RefreshCw,
  Grid3X3,
  BookOpen,
  AlertTriangle,
  Eye
} from "lucide-react";

interface WorkflowStep {
  id: string;
  role: string;
  action: string;
}

interface CertificationCriteria {
  id: string;
  name: string;
  description: string;
  required: boolean;
}

interface QlikMapping {
  id: string;
  qlikApp: string;
  endorsementLevel: "certified" | "promoted" | "none";
  targetWorkspace: string;
  notes: string;
}

interface GovernanceMatrixItem {
  contentType: string;
  certified: boolean;
  promoted: boolean;
  requiresReview: boolean;
  reviewFrequency: string;
}

const defaultCriteria: CertificationCriteria[] = [
  { id: "1", name: "Data accuracy verified", description: "Data sources validated against source systems", required: true },
  { id: "2", name: "Performance optimized", description: "Report loads within acceptable time limits", required: true },
  { id: "3", name: "Security reviewed", description: "RLS and data access controls verified", required: true },
  { id: "4", name: "Documentation complete", description: "Report description, data dictionary provided", required: false },
  { id: "5", name: "Business sign-off", description: "Content owner approved for distribution", required: true },
  { id: "6", name: "Refresh schedule tested", description: "Data refresh runs successfully", required: true },
  { id: "7", name: "Accessibility compliant", description: "Alt text and color contrast verified", required: false },
  { id: "8", name: "Mobile optimized", description: "Report renders correctly on mobile devices", required: false }
];

const defaultGovernanceMatrix: GovernanceMatrixItem[] = [
  { contentType: "Executive Dashboards", certified: true, promoted: false, requiresReview: true, reviewFrequency: "Quarterly" },
  { contentType: "Financial Reports", certified: true, promoted: false, requiresReview: true, reviewFrequency: "Monthly" },
  { contentType: "Operational Metrics", certified: false, promoted: true, requiresReview: true, reviewFrequency: "Quarterly" },
  { contentType: "Department Analytics", certified: false, promoted: true, requiresReview: false, reviewFrequency: "Semi-Annually" },
  { contentType: "Self-Service Reports", certified: false, promoted: false, requiresReview: false, reviewFrequency: "Annually" },
  { contentType: "Ad-hoc Analysis", certified: false, promoted: false, requiresReview: false, reviewFrequency: "None" }
];

const policyTemplates = [
  {
    id: "enterprise",
    name: "Enterprise Standard",
    description: "Comprehensive governance policy for large organizations"
  },
  {
    id: "departmental",
    name: "Departmental",
    description: "Streamlined policy for department-level governance"
  },
  {
    id: "agile",
    name: "Agile Governance",
    description: "Lightweight policy for fast-moving teams"
  }
];

export default function EndorsementStrategyPlanner() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("overview");
  
  const [workflowSteps, setWorkflowSteps] = useState<WorkflowStep[]>([
    { id: "1", role: "Content Creator", action: "Request certification" },
    { id: "2", role: "Data Steward", action: "Validate data accuracy" },
    { id: "3", role: "BI Admin", action: "Review performance & security" },
    { id: "4", role: "Business Owner", action: "Provide sign-off" },
    { id: "5", role: "BI Admin", action: "Apply endorsement badge" }
  ]);
  
  const [criteria, setCriteria] = useState<CertificationCriteria[]>(defaultCriteria);
  const [recertSchedule, setRecertSchedule] = useState("quarterly");
  const [selectedTemplate, setSelectedTemplate] = useState("");
  
  const [qlikMappings, setQlikMappings] = useState<QlikMapping[]>([
    { id: "1", qlikApp: "Sales Dashboard", endorsementLevel: "certified", targetWorkspace: "Enterprise Analytics", notes: "Mission critical" },
    { id: "2", qlikApp: "Marketing Analytics", endorsementLevel: "promoted", targetWorkspace: "Marketing Team", notes: "Department use" },
    { id: "3", qlikApp: "HR Metrics", endorsementLevel: "promoted", targetWorkspace: "HR Analytics", notes: "" },
    { id: "4", qlikApp: "Ad-hoc Reports", endorsementLevel: "none", targetWorkspace: "Self-Service", notes: "User created" }
  ]);
  
  const [governanceMatrix, setGovernanceMatrix] = useState<GovernanceMatrixItem[]>(defaultGovernanceMatrix);
  const [newQlikApp, setNewQlikApp] = useState("");

  const addWorkflowStep = () => {
    const newStep: WorkflowStep = {
      id: Date.now().toString(),
      role: "New Role",
      action: "Define action"
    };
    setWorkflowSteps([...workflowSteps, newStep]);
    toast({ title: "Workflow step added" });
  };

  const removeWorkflowStep = (id: string) => {
    setWorkflowSteps(workflowSteps.filter(step => step.id !== id));
    toast({ title: "Workflow step removed" });
  };

  const updateWorkflowStep = (id: string, field: "role" | "action", value: string) => {
    setWorkflowSteps(workflowSteps.map(step => 
      step.id === id ? { ...step, [field]: value } : step
    ));
  };

  const toggleCriteriaRequired = (id: string) => {
    setCriteria(criteria.map(c => 
      c.id === id ? { ...c, required: !c.required } : c
    ));
  };

  const addQlikMapping = () => {
    if (!newQlikApp.trim()) return;
    const newMapping: QlikMapping = {
      id: Date.now().toString(),
      qlikApp: newQlikApp,
      endorsementLevel: "none",
      targetWorkspace: "",
      notes: ""
    };
    setQlikMappings([...qlikMappings, newMapping]);
    setNewQlikApp("");
    toast({ title: "Qlik app added to mapping" });
  };

  const updateQlikMapping = (id: string, field: keyof QlikMapping, value: string) => {
    setQlikMappings(qlikMappings.map(m => 
      m.id === id ? { ...m, [field]: value } : m
    ));
  };

  const removeQlikMapping = (id: string) => {
    setQlikMappings(qlikMappings.filter(m => m.id !== id));
    toast({ title: "Mapping removed" });
  };

  const toggleMatrixItem = (index: number, field: "certified" | "promoted" | "requiresReview") => {
    const updated = [...governanceMatrix];
    updated[index] = { ...updated[index], [field]: !updated[index][field] };
    if (field === "certified" && updated[index].certified) {
      updated[index].promoted = false;
    }
    if (field === "promoted" && updated[index].promoted) {
      updated[index].certified = false;
    }
    setGovernanceMatrix(updated);
  };

  const generatePolicy = () => {
    if (!selectedTemplate) {
      toast({ title: "Please select a policy template", variant: "destructive" });
      return;
    }
    toast({ 
      title: "Policy generated",
      description: `${policyTemplates.find(p => p.id === selectedTemplate)?.name} policy document created`
    });
  };

  const exportDocumentation = () => {
    const doc = {
      title: "Power BI Endorsement Governance Policy",
      generatedAt: new Date().toISOString(),
      endorsementLevels: {
        certified: "Admin-approved content with gold badge, representing the highest level of trust",
        promoted: "Content owner verified quality with blue badge, recommended for use",
        none: "Standard content without special endorsement"
      },
      certificationWorkflow: workflowSteps,
      reviewCriteria: criteria.filter(c => c.required),
      recertificationSchedule: recertSchedule,
      qlikMappings: qlikMappings,
      governanceMatrix: governanceMatrix
    };
    
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "endorsement-governance-policy.json";
    a.click();
    URL.revokeObjectURL(url);
    
    toast({ 
      title: "Documentation exported",
      description: "Governance policy exported as JSON"
    });
  };

  const copyPolicyToClipboard = () => {
    const policyText = `
POWER BI ENDORSEMENT GOVERNANCE POLICY
======================================

ENDORSEMENT LEVELS
------------------
CERTIFIED (Gold Badge):
- Admin-approved, most trusted content
- Represents official, authoritative data sources
- Requires full governance review

PROMOTED (Blue Badge):
- Content owner verified quality
- Recommended for general use
- Encourages discovery of quality content

NO ENDORSEMENT:
- Standard content
- May be suitable for specific use cases
- No formal quality verification

CERTIFICATION WORKFLOW
----------------------
${workflowSteps.map((step, i) => `${i + 1}. ${step.role}: ${step.action}`).join("\n")}

REVIEW CRITERIA (Required)
--------------------------
${criteria.filter(c => c.required).map(c => `- ${c.name}: ${c.description}`).join("\n")}

RECERTIFICATION SCHEDULE
------------------------
${recertSchedule.charAt(0).toUpperCase() + recertSchedule.slice(1)} reviews required for certified content.

GOVERNANCE MATRIX
-----------------
${governanceMatrix.map(item => 
  `${item.contentType}: ${item.certified ? "Certified" : item.promoted ? "Promoted" : "Standard"} | Review: ${item.reviewFrequency}`
).join("\n")}
    `.trim();
    
    navigator.clipboard.writeText(policyText);
    toast({ title: "Policy copied to clipboard" });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl flex items-center gap-2" data-testid="text-page-title">
            <Award className="h-7 w-7 text-orange-500" />
            Endorsement Strategy Planner
          </h1>
          <p className="text-muted-foreground mt-1">
            Plan and implement Power BI content endorsement governance for your organization
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button 
            variant="outline" 
            onClick={copyPolicyToClipboard}
            data-testid="button-copy-policy"
          >
            <Copy className="h-4 w-4 mr-2" />
            Copy Policy
          </Button>
          <Button 
            onClick={exportDocumentation}
            className="bg-orange-500 hover:bg-orange-600 text-white"
            data-testid="button-export-docs"
          >
            <Download className="h-4 w-4 mr-2" />
            Export Documentation
          </Button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid grid-cols-2 md:grid-cols-5 w-full" data-testid="tabs-endorsement">
          <TabsTrigger value="overview" data-testid="tab-overview">
            <BookOpen className="h-4 w-4 mr-2" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="workflow" data-testid="tab-workflow">
            <Settings className="h-4 w-4 mr-2" />
            Workflow
          </TabsTrigger>
          <TabsTrigger value="mapping" data-testid="tab-mapping">
            <ArrowRight className="h-4 w-4 mr-2" />
            Qlik Mapping
          </TabsTrigger>
          <TabsTrigger value="matrix" data-testid="tab-matrix">
            <Grid3X3 className="h-4 w-4 mr-2" />
            Matrix
          </TabsTrigger>
          <TabsTrigger value="policy" data-testid="tab-policy">
            <FileText className="h-4 w-4 mr-2" />
            Policy
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="bg-orange-500/10 border-orange-500/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-full bg-yellow-500/20">
                    <Award className="h-6 w-6 text-yellow-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">Certified</CardTitle>
                    <Badge variant="outline" className="mt-1 bg-yellow-500/20 text-yellow-700 border-yellow-500/50">
                      Gold Badge
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground mb-3">
                  The highest level of endorsement. Content with this badge has been reviewed and approved by a Power BI admin.
                </p>
                <ul className="text-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Admin-approved and verified</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Official, trusted data source</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Highest visibility in search</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="bg-orange-500/10 border-orange-500/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-full bg-blue-500/20">
                    <Star className="h-6 w-6 text-blue-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">Promoted</CardTitle>
                    <Badge variant="outline" className="mt-1 bg-blue-500/20 text-blue-700 border-blue-500/50">
                      Blue Badge
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground mb-3">
                  Content owners can promote their content to indicate it's quality-verified and ready for broader use.
                </p>
                <ul className="text-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Quality verified by owner</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Recommended for use</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                    <span>Enhanced discoverability</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="bg-orange-500/10 border-orange-500/20">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-full bg-gray-500/20">
                    <Shield className="h-6 w-6 text-gray-600" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">No Endorsement</CardTitle>
                    <Badge variant="outline" className="mt-1 bg-gray-500/20 text-gray-600 border-gray-500/50">
                      Standard
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground mb-3">
                  Standard content without special endorsement. May still be valuable but hasn't undergone formal review.
                </p>
                <ul className="text-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5" />
                    <span>No formal verification</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Eye className="h-4 w-4 text-muted-foreground mt-0.5" />
                    <span>Standard visibility</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Users className="h-4 w-4 text-muted-foreground mt-0.5" />
                    <span>Self-service content</span>
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card className="bg-orange-500/10 border-orange-500/20">
            <CardHeader>
              <CardTitle>Why Use Endorsements?</CardTitle>
              <CardDescription>
                Endorsements help users discover and trust the right content in your Power BI environment
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-3">
                  <h4 className="font-medium flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-orange-500" />
                    Benefits for Users
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>Quickly identify trusted, official reports</li>
                    <li>Filter search results by endorsement level</li>
                    <li>Reduce time spent validating data sources</li>
                    <li>Confidence in decision-making data</li>
                  </ul>
                </div>
                <div className="space-y-3">
                  <h4 className="font-medium flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-orange-500" />
                    Benefits for Governance
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>Establish clear content quality tiers</li>
                    <li>Reduce report sprawl and duplicates</li>
                    <li>Enable self-service with guardrails</li>
                    <li>Track certification compliance</li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="workflow" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="bg-orange-500/10 border-orange-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5 text-orange-500" />
                  Certification Workflow Builder
                </CardTitle>
                <CardDescription>
                  Define the steps required to certify content in your organization
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ScrollArea className="h-[300px] pr-4">
                  <div className="space-y-3">
                    {workflowSteps.map((step, index) => (
                      <div key={step.id} className="flex items-center gap-2">
                        <div className="flex items-center justify-center w-8 h-8 rounded-full bg-orange-500 text-white text-sm font-medium shrink-0">
                          {index + 1}
                        </div>
                        <Input
                          value={step.role}
                          onChange={(e) => updateWorkflowStep(step.id, "role", e.target.value)}
                          className="w-36"
                          placeholder="Role"
                          data-testid={`input-workflow-role-${index}`}
                        />
                        <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                        <Input
                          value={step.action}
                          onChange={(e) => updateWorkflowStep(step.id, "action", e.target.value)}
                          className="flex-1"
                          placeholder="Action"
                          data-testid={`input-workflow-action-${index}`}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeWorkflowStep(step.id)}
                          data-testid={`button-remove-step-${index}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
                <Button onClick={addWorkflowStep} variant="outline" className="w-full" data-testid="button-add-step">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Workflow Step
                </Button>
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card className="bg-orange-500/10 border-orange-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-orange-500" />
                    Review Criteria Checklist
                  </CardTitle>
                  <CardDescription>
                    Select required criteria for certification approval
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[200px] pr-4">
                    <div className="space-y-3">
                      {criteria.map((item) => (
                        <div key={item.id} className="flex items-start gap-3">
                          <Checkbox
                            id={item.id}
                            checked={item.required}
                            onCheckedChange={() => toggleCriteriaRequired(item.id)}
                            data-testid={`checkbox-criteria-${item.id}`}
                          />
                          <div className="space-y-0.5">
                            <Label htmlFor={item.id} className="font-medium cursor-pointer">
                              {item.name}
                            </Label>
                            <p className="text-xs text-muted-foreground">{item.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>

              <Card className="bg-orange-500/10 border-orange-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-5 w-5 text-orange-500" />
                    Recertification Schedule
                  </CardTitle>
                  <CardDescription>
                    How often should certified content be re-reviewed?
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Select value={recertSchedule} onValueChange={setRecertSchedule}>
                    <SelectTrigger data-testid="select-recert-schedule">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="quarterly">Quarterly</SelectItem>
                      <SelectItem value="semi-annually">Semi-Annually</SelectItem>
                      <SelectItem value="annually">Annually</SelectItem>
                    </SelectContent>
                  </Select>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="mapping" className="space-y-4">
          <Card className="bg-orange-500/10 border-orange-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowRight className="h-5 w-5 text-orange-500" />
                Qlik to Power BI Endorsement Mapping
              </CardTitle>
              <CardDescription>
                Map your Qlik published apps to appropriate Power BI endorsement levels
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Input
                  placeholder="Enter Qlik app name..."
                  value={newQlikApp}
                  onChange={(e) => setNewQlikApp(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addQlikMapping()}
                  data-testid="input-new-qlik-app"
                />
                <Button onClick={addQlikMapping} data-testid="button-add-qlik-app">
                  <Plus className="h-4 w-4 mr-2" />
                  Add App
                </Button>
              </div>

              <ScrollArea className="h-[400px]">
                <div className="space-y-3">
                  {qlikMappings.map((mapping, index) => (
                    <div key={mapping.id} className="p-4 rounded-lg border bg-background">
                      <div className="grid gap-3 md:grid-cols-4 items-end">
                        <div className="space-y-1">
                          <Label className="text-xs">Qlik App</Label>
                          <Input
                            value={mapping.qlikApp}
                            onChange={(e) => updateQlikMapping(mapping.id, "qlikApp", e.target.value)}
                            data-testid={`input-qlik-app-${index}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Endorsement Level</Label>
                          <Select
                            value={mapping.endorsementLevel}
                            onValueChange={(value) => updateQlikMapping(mapping.id, "endorsementLevel", value)}
                          >
                            <SelectTrigger data-testid={`select-endorsement-${index}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="certified">
                                <div className="flex items-center gap-2">
                                  <Award className="h-4 w-4 text-yellow-600" />
                                  Certified
                                </div>
                              </SelectItem>
                              <SelectItem value="promoted">
                                <div className="flex items-center gap-2">
                                  <Star className="h-4 w-4 text-blue-600" />
                                  Promoted
                                </div>
                              </SelectItem>
                              <SelectItem value="none">
                                <div className="flex items-center gap-2">
                                  <Shield className="h-4 w-4 text-gray-500" />
                                  No Endorsement
                                </div>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Target Workspace</Label>
                          <Input
                            value={mapping.targetWorkspace}
                            onChange={(e) => updateQlikMapping(mapping.id, "targetWorkspace", e.target.value)}
                            placeholder="Power BI workspace"
                            data-testid={`input-workspace-${index}`}
                          />
                        </div>
                        <div className="flex gap-2">
                          <Input
                            value={mapping.notes}
                            onChange={(e) => updateQlikMapping(mapping.id, "notes", e.target.value)}
                            placeholder="Notes..."
                            className="flex-1"
                            data-testid={`input-notes-${index}`}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeQlikMapping(mapping.id)}
                            data-testid={`button-remove-mapping-${index}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        {mapping.endorsementLevel === "certified" && (
                          <Badge className="bg-yellow-500/20 text-yellow-700 border-yellow-500/50">
                            <Award className="h-3 w-3 mr-1" />
                            Certified
                          </Badge>
                        )}
                        {mapping.endorsementLevel === "promoted" && (
                          <Badge className="bg-blue-500/20 text-blue-700 border-blue-500/50">
                            <Star className="h-3 w-3 mr-1" />
                            Promoted
                          </Badge>
                        )}
                        {mapping.endorsementLevel === "none" && (
                          <Badge variant="secondary">
                            <Shield className="h-3 w-3 mr-1" />
                            Standard
                          </Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Certified</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-yellow-600" data-testid="text-certified-count">
                  {qlikMappings.filter(m => m.endorsementLevel === "certified").length}
                </div>
                <p className="text-xs text-muted-foreground">apps mapped</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Promoted</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-blue-600" data-testid="text-promoted-count">
                  {qlikMappings.filter(m => m.endorsementLevel === "promoted").length}
                </div>
                <p className="text-xs text-muted-foreground">apps mapped</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Standard</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-gray-600" data-testid="text-standard-count">
                  {qlikMappings.filter(m => m.endorsementLevel === "none").length}
                </div>
                <p className="text-xs text-muted-foreground">apps mapped</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="matrix" className="space-y-4">
          <Card className="bg-orange-500/10 border-orange-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Grid3X3 className="h-5 w-5 text-orange-500" />
                Visual Governance Matrix
              </CardTitle>
              <CardDescription>
                Define endorsement policies by content type across your organization
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="text-left py-3 px-4 font-medium">Content Type</th>
                      <th className="text-center py-3 px-4 font-medium">
                        <div className="flex items-center justify-center gap-1">
                          <Award className="h-4 w-4 text-yellow-600" />
                          Certified
                        </div>
                      </th>
                      <th className="text-center py-3 px-4 font-medium">
                        <div className="flex items-center justify-center gap-1">
                          <Star className="h-4 w-4 text-blue-600" />
                          Promoted
                        </div>
                      </th>
                      <th className="text-center py-3 px-4 font-medium">Requires Review</th>
                      <th className="text-center py-3 px-4 font-medium">Review Frequency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {governanceMatrix.map((item, index) => (
                      <tr key={item.contentType} className="border-b hover:bg-muted/50">
                        <td className="py-3 px-4 font-medium">{item.contentType}</td>
                        <td className="py-3 px-4 text-center">
                          <Checkbox
                            checked={item.certified}
                            onCheckedChange={() => toggleMatrixItem(index, "certified")}
                            data-testid={`checkbox-matrix-certified-${index}`}
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          <Checkbox
                            checked={item.promoted}
                            onCheckedChange={() => toggleMatrixItem(index, "promoted")}
                            data-testid={`checkbox-matrix-promoted-${index}`}
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          <Checkbox
                            checked={item.requiresReview}
                            onCheckedChange={() => toggleMatrixItem(index, "requiresReview")}
                            data-testid={`checkbox-matrix-review-${index}`}
                          />
                        </td>
                        <td className="py-3 px-4 text-center">
                          <Select
                            value={item.reviewFrequency}
                            onValueChange={(value) => {
                              const updated = [...governanceMatrix];
                              updated[index] = { ...updated[index], reviewFrequency: value };
                              setGovernanceMatrix(updated);
                            }}
                          >
                            <SelectTrigger className="w-32" data-testid={`select-frequency-${index}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Monthly">Monthly</SelectItem>
                              <SelectItem value="Quarterly">Quarterly</SelectItem>
                              <SelectItem value="Semi-Annually">Semi-Annually</SelectItem>
                              <SelectItem value="Annually">Annually</SelectItem>
                              <SelectItem value="None">None</SelectItem>
                            </SelectContent>
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Matrix Summary</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Content requiring certification:</span>
                  <span className="font-medium">{governanceMatrix.filter(m => m.certified).length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Content eligible for promotion:</span>
                  <span className="font-medium">{governanceMatrix.filter(m => m.promoted).length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Content requiring review:</span>
                  <span className="font-medium">{governanceMatrix.filter(m => m.requiresReview).length}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Review Schedule Overview</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {["Monthly", "Quarterly", "Semi-Annually", "Annually", "None"].map(freq => {
                  const count = governanceMatrix.filter(m => m.reviewFrequency === freq).length;
                  if (count === 0) return null;
                  return (
                    <div key={freq} className="flex justify-between">
                      <span className="text-muted-foreground">{freq}:</span>
                      <span className="font-medium">{count} content types</span>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="policy" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="bg-orange-500/10 border-orange-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-orange-500" />
                  Policy Template Generator
                </CardTitle>
                <CardDescription>
                  Generate a governance policy document based on your configuration
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  {policyTemplates.map((template) => (
                    <div
                      key={template.id}
                      className={`p-4 rounded-lg border cursor-pointer transition-colors ${
                        selectedTemplate === template.id
                          ? "border-orange-500 bg-orange-500/10"
                          : "hover:border-muted-foreground/50"
                      }`}
                      onClick={() => setSelectedTemplate(template.id)}
                      data-testid={`card-template-${template.id}`}
                    >
                      <div className="flex items-center gap-3">
                        <Checkbox
                          checked={selectedTemplate === template.id}
                          onCheckedChange={() => setSelectedTemplate(template.id)}
                          data-testid={`checkbox-template-${template.id}`}
                        />
                        <div>
                          <h4 className="font-medium">{template.name}</h4>
                          <p className="text-sm text-muted-foreground">{template.description}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <Button
                  onClick={generatePolicy}
                  className="w-full bg-orange-500 hover:bg-orange-600 text-white"
                  data-testid="button-generate-policy"
                >
                  <FileText className="h-4 w-4 mr-2" />
                  Generate Policy Document
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Policy Preview</CardTitle>
                <CardDescription>
                  Preview of your endorsement governance policy
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[350px] rounded border p-4 bg-muted/30">
                  <div className="space-y-4 text-sm">
                    <div>
                      <h4 className="font-bold text-orange-500">ENDORSEMENT LEVELS</h4>
                      <Separator className="my-2" />
                      <div className="space-y-2 mt-2">
                        <p><strong>Certified:</strong> Admin-approved, official content with gold badge</p>
                        <p><strong>Promoted:</strong> Owner-verified quality content with blue badge</p>
                        <p><strong>Standard:</strong> Unendorsed content</p>
                      </div>
                    </div>

                    <div>
                      <h4 className="font-bold text-orange-500">CERTIFICATION WORKFLOW</h4>
                      <Separator className="my-2" />
                      <ol className="list-decimal list-inside space-y-1 mt-2">
                        {workflowSteps.map((step) => (
                          <li key={step.id}>
                            <strong>{step.role}:</strong> {step.action}
                          </li>
                        ))}
                      </ol>
                    </div>

                    <div>
                      <h4 className="font-bold text-orange-500">REQUIRED CRITERIA</h4>
                      <Separator className="my-2" />
                      <ul className="list-disc list-inside space-y-1 mt-2">
                        {criteria.filter(c => c.required).map((c) => (
                          <li key={c.id}>{c.name}</li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <h4 className="font-bold text-orange-500">RECERTIFICATION</h4>
                      <Separator className="my-2" />
                      <p className="mt-2">
                        Certified content must be reviewed on a <strong>{recertSchedule}</strong> basis.
                      </p>
                    </div>
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Download className="h-5 w-5" />
                Export Options
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" onClick={exportDocumentation} data-testid="button-export-json">
                  <Download className="h-4 w-4 mr-2" />
                  Export as JSON
                </Button>
                <Button variant="outline" onClick={copyPolicyToClipboard} data-testid="button-copy-text">
                  <Copy className="h-4 w-4 mr-2" />
                  Copy as Text
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
