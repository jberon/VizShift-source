import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Shield,
  Lock,
  FileCheck,
  AlertTriangle,
  Download,
  Eye,
  Users,
  Building2,
  Clock,
  CheckCircle,
  XCircle,
  FileText,
  Settings,
  Database,
  Key,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Folder,
  BookOpen,
  ClipboardCheck,
  History,
  Search,
  Filter,
  Copy,
} from "lucide-react";

interface DataClassification {
  id: string;
  name: string;
  level: "public" | "internal" | "confidential" | "restricted";
  description: string;
  assetCount: number;
  retentionDays: number;
  encryptionRequired: boolean;
  accessApprovalRequired: boolean;
}

interface AccessControlRule {
  id: string;
  role: string;
  public: "full" | "read" | "none";
  internal: "full" | "read" | "none";
  confidential: "full" | "read" | "none";
  restricted: "full" | "read" | "none";
}

interface RetentionPolicy {
  id: string;
  name: string;
  classification: string;
  retentionPeriod: string;
  archiveAfter: string;
  deleteAfter: string;
  status: "active" | "pending" | "inactive";
}

interface PolicyViolation {
  id: string;
  timestamp: Date;
  asset: string;
  violation: string;
  severity: "critical" | "high" | "medium" | "low";
  user: string;
  status: "open" | "investigating" | "resolved";
  action: string;
}

interface DepartmentCompliance {
  id: string;
  department: string;
  complianceScore: number;
  totalAssets: number;
  compliantAssets: number;
  violations: number;
  lastAudit: string;
  status: "compliant" | "non-compliant" | "pending-review";
}

interface PolicyTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  lastUpdated: string;
  usageCount: number;
}

interface ComplianceChecklistItem {
  id: string;
  requirement: string;
  category: string;
  status: "complete" | "in-progress" | "not-started";
  notes: string;
}

interface EnforcementAction {
  id: string;
  timestamp: Date;
  action: string;
  target: string;
  triggeredBy: string;
  result: "success" | "failed" | "pending";
  details: string;
}

const dataClassifications: DataClassification[] = [
  { id: "1", name: "Public Data", level: "public", description: "Data intended for public release", assetCount: 45, retentionDays: 365, encryptionRequired: false, accessApprovalRequired: false },
  { id: "2", name: "Internal Data", level: "internal", description: "Data for internal use only", assetCount: 128, retentionDays: 730, encryptionRequired: false, accessApprovalRequired: false },
  { id: "3", name: "Confidential Data", level: "confidential", description: "Sensitive business information", assetCount: 87, retentionDays: 1095, encryptionRequired: true, accessApprovalRequired: true },
  { id: "4", name: "Restricted/PHI", level: "restricted", description: "Protected Health Information", assetCount: 34, retentionDays: 2555, encryptionRequired: true, accessApprovalRequired: true },
];

const accessControlRules: AccessControlRule[] = [
  { id: "1", role: "Administrator", public: "full", internal: "full", confidential: "full", restricted: "full" },
  { id: "2", role: "Data Steward", public: "full", internal: "full", confidential: "full", restricted: "read" },
  { id: "3", role: "Analyst", public: "full", internal: "full", confidential: "read", restricted: "none" },
  { id: "4", role: "Report Consumer", public: "read", internal: "read", confidential: "none", restricted: "none" },
  { id: "5", role: "External Partner", public: "read", internal: "none", confidential: "none", restricted: "none" },
];

const retentionPolicies: RetentionPolicy[] = [
  { id: "1", name: "Standard Public Data", classification: "Public", retentionPeriod: "1 year", archiveAfter: "6 months", deleteAfter: "1 year", status: "active" },
  { id: "2", name: "Internal Business Data", classification: "Internal", retentionPeriod: "2 years", archiveAfter: "1 year", deleteAfter: "2 years", status: "active" },
  { id: "3", name: "Confidential Records", classification: "Confidential", retentionPeriod: "3 years", archiveAfter: "2 years", deleteAfter: "3 years", status: "active" },
  { id: "4", name: "Sensitive Data Retention", classification: "Restricted", retentionPeriod: "7 years", archiveAfter: "3 years", deleteAfter: "7 years", status: "active" },
  { id: "5", name: "Financial Records", classification: "Confidential", retentionPeriod: "7 years", archiveAfter: "3 years", deleteAfter: "7 years", status: "pending" },
];

const policyViolations: PolicyViolation[] = [
  { id: "1", timestamp: new Date(Date.now() - 1000 * 60 * 30), asset: "Patient_Demographics.pbix", violation: "Unauthorized access attempt", severity: "critical", user: "external_user@partner.com", status: "investigating", action: "Access blocked, security team notified" },
  { id: "2", timestamp: new Date(Date.now() - 1000 * 60 * 120), asset: "Financial_Report_Q4.pbix", violation: "Missing data classification", severity: "high", user: "analyst@healthcare.org", status: "open", action: "Awaiting classification review" },
  { id: "3", timestamp: new Date(Date.now() - 1000 * 60 * 240), asset: "HR_Compensation.pbix", violation: "Retention policy exceeded", severity: "medium", user: "system", status: "resolved", action: "Data archived per policy" },
  { id: "4", timestamp: new Date(Date.now() - 1000 * 60 * 480), asset: "Marketing_Analytics.pbix", violation: "Unapproved data export", severity: "high", user: "marketing@healthcare.org", status: "investigating", action: "Export permissions revoked" },
  { id: "5", timestamp: new Date(Date.now() - 1000 * 60 * 720), asset: "Claims_Dashboard.pbix", violation: "Encryption not enabled", severity: "critical", user: "system", status: "resolved", action: "Encryption applied automatically" },
];

const departmentCompliance: DepartmentCompliance[] = [
  { id: "1", department: "Clinical Operations", complianceScore: 94, totalAssets: 42, compliantAssets: 40, violations: 2, lastAudit: "2024-01-15", status: "compliant" },
  { id: "2", department: "Finance", complianceScore: 98, totalAssets: 28, compliantAssets: 28, violations: 0, lastAudit: "2024-01-18", status: "compliant" },
  { id: "3", department: "Human Resources", complianceScore: 85, totalAssets: 12, compliantAssets: 10, violations: 3, lastAudit: "2024-01-10", status: "pending-review" },
  { id: "4", department: "Supply Chain", complianceScore: 91, totalAssets: 18, compliantAssets: 17, violations: 1, lastAudit: "2024-01-12", status: "compliant" },
  { id: "5", department: "Quality Assurance", complianceScore: 76, totalAssets: 15, compliantAssets: 11, violations: 5, lastAudit: "2024-01-08", status: "non-compliant" },
  { id: "6", department: "IT Operations", complianceScore: 100, totalAssets: 8, compliantAssets: 8, violations: 0, lastAudit: "2024-01-20", status: "compliant" },
  { id: "7", department: "Research", complianceScore: 88, totalAssets: 22, compliantAssets: 19, violations: 4, lastAudit: "2024-01-14", status: "pending-review" },
];

const policyTemplates: PolicyTemplate[] = [
  { id: "1", name: "Data Protection Policy", category: "Healthcare", description: "Comprehensive policy for PHI handling and protection", lastUpdated: "2024-01-10", usageCount: 12 },
  { id: "2", name: "Data Classification Standard", category: "Governance", description: "Standard template for data classification levels", lastUpdated: "2024-01-15", usageCount: 28 },
  { id: "3", name: "Access Control Matrix", category: "Security", description: "Role-based access control policy template", lastUpdated: "2024-01-12", usageCount: 15 },
  { id: "4", name: "Data Retention Schedule", category: "Compliance", description: "Retention periods by data classification", lastUpdated: "2024-01-18", usageCount: 8 },
  { id: "5", name: "Incident Response Procedure", category: "Security", description: "Steps for handling security incidents", lastUpdated: "2024-01-08", usageCount: 5 },
  { id: "6", name: "Third-Party Data Sharing", category: "Governance", description: "Guidelines for external data sharing", lastUpdated: "2024-01-14", usageCount: 10 },
];

const complianceChecklist: ComplianceChecklistItem[] = [
  { id: "1", requirement: "Assign Security Officer", category: "Administrative", status: "complete", notes: "Dr. James Wilson assigned" },
  { id: "2", requirement: "Conduct Risk Assessment", category: "Administrative", status: "complete", notes: "Annual assessment completed Jan 2024" },
  { id: "3", requirement: "Implement Access Controls", category: "Technical", status: "complete", notes: "RBAC implemented across all systems" },
  { id: "4", requirement: "Enable Audit Logging", category: "Technical", status: "complete", notes: "7-year retention configured" },
  { id: "5", requirement: "Encrypt PHI at Rest", category: "Technical", status: "complete", notes: "AES-256 encryption enabled" },
  { id: "6", requirement: "Encrypt PHI in Transit", category: "Technical", status: "complete", notes: "TLS 1.3 enforced" },
  { id: "7", requirement: "Business Associate Agreements", category: "Administrative", status: "in-progress", notes: "3 of 5 BAAs signed" },
  { id: "8", requirement: "Workforce Training", category: "Administrative", status: "in-progress", notes: "85% completion rate" },
  { id: "9", requirement: "Incident Response Plan", category: "Administrative", status: "complete", notes: "Plan documented and tested" },
  { id: "10", requirement: "Physical Safeguards", category: "Physical", status: "complete", notes: "Data center certified" },
  { id: "11", requirement: "Minimum Necessary Standard", category: "Administrative", status: "in-progress", notes: "Policy under review" },
  { id: "12", requirement: "Patient Rights Procedures", category: "Administrative", status: "not-started", notes: "Scheduled for Q2" },
];

const enforcementActions: EnforcementAction[] = [
  { id: "1", timestamp: new Date(Date.now() - 1000 * 60 * 15), action: "Access Revoked", target: "external_user@partner.com", triggeredBy: "Violation Alert", result: "success", details: "Unauthorized PHI access attempt blocked" },
  { id: "2", timestamp: new Date(Date.now() - 1000 * 60 * 45), action: "Data Encrypted", target: "Claims_Dashboard.pbix", triggeredBy: "Auto-Policy", result: "success", details: "Missing encryption detected and applied" },
  { id: "3", timestamp: new Date(Date.now() - 1000 * 60 * 90), action: "Classification Applied", target: "New_Report_Bundle", triggeredBy: "Data Steward", result: "success", details: "Bulk classification for 15 assets" },
  { id: "4", timestamp: new Date(Date.now() - 1000 * 60 * 180), action: "Data Archived", target: "Legacy_Reports_2022", triggeredBy: "Retention Policy", result: "success", details: "23 reports moved to cold storage" },
  { id: "5", timestamp: new Date(Date.now() - 1000 * 60 * 360), action: "Export Blocked", target: "Financial_Forecast.pbix", triggeredBy: "DLP Rule", result: "success", details: "Unapproved external export prevented" },
  { id: "6", timestamp: new Date(Date.now() - 1000 * 60 * 480), action: "Quarantine Applied", target: "Unknown_Upload.qvw", triggeredBy: "Security Scan", result: "pending", details: "Awaiting manual review" },
];

function getClassificationBadge(level: "public" | "internal" | "confidential" | "restricted") {
  switch (level) {
    case "public": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", label: "Public" };
    case "internal": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "Internal" };
    case "confidential": return { color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400", label: "Confidential" };
    case "restricted": return { color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", label: "Restricted" };
  }
}

function getAccessBadge(access: "full" | "read" | "none") {
  switch (access) {
    case "full": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", label: "Full" };
    case "read": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "Read" };
    case "none": return { color: "bg-gray-100 text-gray-500 dark:bg-gray-800/50 dark:text-gray-400", label: "None" };
  }
}

function getSeverityBadge(severity: "critical" | "high" | "medium" | "low") {
  switch (severity) {
    case "critical": return { color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", label: "Critical" };
    case "high": return { color: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400", label: "High" };
    case "medium": return { color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400", label: "Medium" };
    case "low": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "Low" };
  }
}

function getComplianceStatusBadge(status: "compliant" | "non-compliant" | "pending-review") {
  switch (status) {
    case "compliant": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", icon: CheckCircle, label: "Compliant" };
    case "non-compliant": return { color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", icon: XCircle, label: "Non-Compliant" };
    case "pending-review": return { color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400", icon: Clock, label: "Pending Review" };
  }
}

function getChecklistStatusBadge(status: "complete" | "in-progress" | "not-started") {
  switch (status) {
    case "complete": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", label: "Complete" };
    case "in-progress": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "In Progress" };
    case "not-started": return { color: "bg-gray-100 text-gray-600 dark:bg-gray-800/50 dark:text-gray-400", label: "Not Started" };
  }
}

function formatTimeAgo(date: Date) {
  const minutes = Math.floor((Date.now() - date.getTime()) / (1000 * 60));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function GovernancePolicyCenter() {
  const { isDemoMode } = useDemoMode();
  const [violationFilter, setViolationFilter] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");

  const { data: rawCertifications } = useQuery<{ id: string; name: string; status: string; category: string }[]>({
    queryKey: ["/api/compliance-certifications"],
  });

  const { data: rawChecklistItems } = useQuery<ComplianceChecklistItem[]>({
    queryKey: ["/api/checklist-items"],
  });

  const activeChecklist = rawChecklistItems ?? complianceChecklist;

  const overallComplianceScore = Math.round(
    departmentCompliance.reduce((acc, dept) => acc + dept.complianceScore, 0) / departmentCompliance.length
  );

  const totalAssets = dataClassifications.reduce((acc, c) => acc + c.assetCount, 0);
  const openViolations = policyViolations.filter(v => v.status !== "resolved").length;
  const complianceProgress = Math.round(
    (activeChecklist.filter((item: ComplianceChecklistItem) => item.status === "complete").length / activeChecklist.length) * 100
  );

  const filteredViolations = policyViolations.filter(v => {
    if (violationFilter === "all") return true;
    return v.status === violationFilter;
  });


  return (
    <div className="p-6">
      <Alert className="mb-4 border-amber-500/50 bg-amber-50 dark:bg-amber-950/20" data-testid="alert-demo-data">
        <AlertTriangle className="h-4 w-4 text-amber-600" />
        <AlertTitle>Demo data — not your organization's actual compliance posture</AlertTitle>
        <AlertDescription>
          The HIPAA checklist items, policy violations, classification counts,
          and compliance scores on this page are seeded illustrative data shipped
          with the platform. They do <strong>not</strong> reflect any real
          assessment of your environment. Wire this page to your own
          GRC system of record (RSA Archer, ServiceNow GRC, etc.) before treating
          any number here as evidence.
        </AlertDescription>
      </Alert>
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-primary/10 rounded-lg">
          <Shield className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Governance Policy Center</h1>
          <p className="text-muted-foreground">Data governance policies and compliance management</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Badge className={overallComplianceScore >= 90 ? "bg-green-500/10 text-green-600 border-green-500/20" : overallComplianceScore >= 75 ? "bg-yellow-500/10 text-yellow-600 border-yellow-500/20" : "bg-red-500/10 text-red-600 border-red-500/20"}>
            <ShieldCheck className="w-3 h-3 mr-1" />
            {overallComplianceScore}% Compliant
          </Badge>
          <Button variant="outline" data-testid="button-export-report">
            <Download className="w-4 h-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <ShieldCheck className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-compliance-score">{overallComplianceScore}%</p>
                <p className="text-xs text-muted-foreground">Compliance Score</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Database className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-total-assets">{totalAssets}</p>
                <p className="text-xs text-muted-foreground">Governed Assets</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-open-violations">{openViolations}</p>
                <p className="text-xs text-muted-foreground">Open Violations</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <ClipboardCheck className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-compliance-progress">{complianceProgress}%</p>
                <p className="text-xs text-muted-foreground">Compliance Status</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="classification" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="classification" data-testid="tab-classification">
            <Folder className="w-4 h-4 mr-2" />
            Classification
          </TabsTrigger>
          <TabsTrigger value="access" data-testid="tab-access">
            <Key className="w-4 h-4 mr-2" />
            Access Control
          </TabsTrigger>
          <TabsTrigger value="retention" data-testid="tab-retention">
            <Clock className="w-4 h-4 mr-2" />
            Retention
          </TabsTrigger>
          <TabsTrigger value="violations" data-testid="tab-violations">
            <AlertTriangle className="w-4 h-4 mr-2" />
            Violations
          </TabsTrigger>
          <TabsTrigger value="departments" data-testid="tab-departments">
            <Building2 className="w-4 h-4 mr-2" />
            Departments
          </TabsTrigger>
          <TabsTrigger value="compliance" data-testid="tab-compliance">
            <FileCheck className="w-4 h-4 mr-2" />
            Compliance
          </TabsTrigger>
          <TabsTrigger value="templates" data-testid="tab-templates">
            <BookOpen className="w-4 h-4 mr-2" />
            Templates
          </TabsTrigger>
          <TabsTrigger value="enforcement" data-testid="tab-enforcement">
            <History className="w-4 h-4 mr-2" />
            Enforcement Log
          </TabsTrigger>
        </TabsList>

        <TabsContent value="classification" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Folder className="w-5 h-5" />
                Data Classification Policies
              </CardTitle>
              <CardDescription>Define how data is categorized and protected based on sensitivity levels</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                {dataClassifications.map((classification) => {
                  const badge = getClassificationBadge(classification.level);
                  return (
                    <Card key={classification.id} className="border">
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between mb-3">
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <h3 className="font-semibold">{classification.name}</h3>
                              <Badge className={badge.color}>{badge.label}</Badge>
                            </div>
                            <p className="text-sm text-muted-foreground">{classification.description}</p>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div className="flex items-center gap-2">
                            <Database className="w-4 h-4 text-muted-foreground" />
                            <span>{classification.assetCount} assets</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-muted-foreground" />
                            <span>{classification.retentionDays} days retention</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Lock className="w-4 h-4 text-muted-foreground" />
                            <span>{classification.encryptionRequired ? "Encryption required" : "No encryption"}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-muted-foreground" />
                            <span>{classification.accessApprovalRequired ? "Approval required" : "Open access"}</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" data-testid="button-add-classification">
                  <Folder className="w-4 h-4 mr-2" />
                  Add Classification
                </Button>
                <Button variant="outline" data-testid="button-edit-policies">
                  <Settings className="w-4 h-4 mr-2" />
                  Edit Policies
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="access" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Key className="w-5 h-5" />
                Access Control Rules Matrix
              </CardTitle>
              <CardDescription>Role-based access permissions for each data classification level</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Role</TableHead>
                    <TableHead className="text-center">Public</TableHead>
                    <TableHead className="text-center">Internal</TableHead>
                    <TableHead className="text-center">Confidential</TableHead>
                    <TableHead className="text-center">Restricted</TableHead>
                    <TableHead className="text-center">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accessControlRules.map((rule) => (
                    <TableRow key={rule.id} data-testid={`row-access-rule-${rule.id}`}>
                      <TableCell className="font-medium">{rule.role}</TableCell>
                      <TableCell className="text-center">
                        <Badge className={getAccessBadge(rule.public).color}>{getAccessBadge(rule.public).label}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge className={getAccessBadge(rule.internal).color}>{getAccessBadge(rule.internal).label}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge className={getAccessBadge(rule.confidential).color}>{getAccessBadge(rule.confidential).label}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge className={getAccessBadge(rule.restricted).color}>{getAccessBadge(rule.restricted).label}</Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Button variant="ghost" size="icon" data-testid={`button-edit-rule-${rule.id}`}>
                          <Settings className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-add-role">
                  <Users className="w-4 h-4 mr-2" />
                  Add Role
                </Button>
                <Button variant="outline" data-testid="button-sync-permissions">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Sync Permissions
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="retention" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="w-5 h-5" />
                Data Retention Policies
              </CardTitle>
              <CardDescription>Configure how long data is retained before archival or deletion</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Policy Name</TableHead>
                    <TableHead>Classification</TableHead>
                    <TableHead>Retention Period</TableHead>
                    <TableHead>Archive After</TableHead>
                    <TableHead>Delete After</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {retentionPolicies.map((policy) => (
                    <TableRow key={policy.id} data-testid={`row-retention-policy-${policy.id}`}>
                      <TableCell className="font-medium">{policy.name}</TableCell>
                      <TableCell>{policy.classification}</TableCell>
                      <TableCell>{policy.retentionPeriod}</TableCell>
                      <TableCell>{policy.archiveAfter}</TableCell>
                      <TableCell>{policy.deleteAfter}</TableCell>
                      <TableCell>
                        <Badge className={policy.status === "active" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400"}>
                          {policy.status === "active" ? "Active" : "Pending"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="icon" data-testid={`button-edit-retention-${policy.id}`}>
                            <Settings className="w-4 h-4" />
                          </Button>
                          <Button variant="ghost" size="icon" data-testid={`button-view-retention-${policy.id}`}>
                            <Eye className="w-4 h-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-add-retention-policy">
                  <Clock className="w-4 h-4 mr-2" />
                  Add Policy
                </Button>
                <Button variant="outline" data-testid="button-run-retention-audit">
                  <FileCheck className="w-4 h-4 mr-2" />
                  Run Audit
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="violations" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5" />
                  Policy Violation Alerts
                </CardTitle>
                <CardDescription>Monitor and respond to policy violations across assets</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select value={violationFilter} onValueChange={setViolationFilter}>
                  <SelectTrigger className="w-[150px]" data-testid="select-violation-filter">
                    <Filter className="w-4 h-4 mr-2" />
                    <SelectValue placeholder="Filter" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="investigating">Investigating</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Asset</TableHead>
                    <TableHead>Violation</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Action Taken</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredViolations.map((violation) => {
                    const severityBadge = getSeverityBadge(violation.severity);
                    return (
                      <TableRow key={violation.id} data-testid={`row-violation-${violation.id}`}>
                        <TableCell className="text-muted-foreground">{formatTimeAgo(violation.timestamp)}</TableCell>
                        <TableCell className="font-medium">{violation.asset}</TableCell>
                        <TableCell>{violation.violation}</TableCell>
                        <TableCell>
                          <Badge className={severityBadge.color}>{severityBadge.label}</Badge>
                        </TableCell>
                        <TableCell className="text-sm">{violation.user}</TableCell>
                        <TableCell>
                          <Badge className={
                            violation.status === "resolved" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" :
                            violation.status === "investigating" ? "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" :
                            "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                          }>
                            {violation.status.charAt(0).toUpperCase() + violation.status.slice(1)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{violation.action}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="departments" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="w-5 h-5" />
                Compliance Status by Department
              </CardTitle>
              <CardDescription>Overview of data governance compliance across organizational units</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Department</TableHead>
                    <TableHead>Compliance Score</TableHead>
                    <TableHead>Assets</TableHead>
                    <TableHead>Compliant</TableHead>
                    <TableHead>Violations</TableHead>
                    <TableHead>Last Audit</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departmentCompliance.map((dept) => {
                    const statusBadge = getComplianceStatusBadge(dept.status);
                    const StatusIcon = statusBadge.icon;
                    return (
                      <TableRow key={dept.id} data-testid={`row-department-${dept.id}`}>
                        <TableCell className="font-medium">{dept.department}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Progress value={dept.complianceScore} className="w-16 h-2" />
                            <span className="text-sm font-medium">{dept.complianceScore}%</span>
                          </div>
                        </TableCell>
                        <TableCell>{dept.totalAssets}</TableCell>
                        <TableCell>{dept.compliantAssets}</TableCell>
                        <TableCell>
                          {dept.violations > 0 ? (
                            <span className="text-red-600 font-medium">{dept.violations}</span>
                          ) : (
                            <span className="text-green-600">0</span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{dept.lastAudit}</TableCell>
                        <TableCell>
                          <Badge className={statusBadge.color}>
                            <StatusIcon className="w-3 h-3 mr-1" />
                            {statusBadge.label}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-schedule-audit">
                  <FileCheck className="w-4 h-4 mr-2" />
                  Schedule Audit
                </Button>
                <Button variant="outline" data-testid="button-export-department-report">
                  <Download className="w-4 h-4 mr-2" />
                  Export Report
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="compliance" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <FileCheck className="w-5 h-5" />
                    Compliance Checklist
                  </CardTitle>
                  <CardDescription>Track compliance with security and governance requirements</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <p className="text-2xl font-bold" data-testid="text-compliance-percentage">{complianceProgress}%</p>
                    <p className="text-xs text-muted-foreground">Complete</p>
                  </div>
                  <Progress value={complianceProgress} className="w-24 h-3" />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"></TableHead>
                    <TableHead>Requirement</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {complianceChecklist.map((item) => {
                    const statusBadge = getChecklistStatusBadge(item.status);
                    return (
                      <TableRow key={item.id} data-testid={`row-compliance-${item.id}`}>
                        <TableCell>
                          <Checkbox
                            checked={item.status === "complete"}
                            disabled
                            data-testid={`checkbox-compliance-${item.id}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{item.requirement}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{item.category}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge className={statusBadge.color}>{statusBadge.label}</Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{item.notes}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-update-checklist">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Update Status
                </Button>
                <Button variant="outline" data-testid="button-export-compliance">
                  <Download className="w-4 h-4 mr-2" />
                  Export Checklist
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5" />
                  Policy Templates Library
                </CardTitle>
                <CardDescription>Pre-built governance policy templates for common use cases</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Search templates..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-9 w-[200px]"
                    data-testid="input-search-templates"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {policyTemplates
                  .filter(t => t.name.toLowerCase().includes(searchTerm.toLowerCase()) || t.category.toLowerCase().includes(searchTerm.toLowerCase()))
                  .map((template) => (
                    <Card key={template.id} className="border" data-testid={`card-template-${template.id}`}>
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between mb-2">
                          <Badge variant="outline">{template.category}</Badge>
                          <span className="text-xs text-muted-foreground">{template.usageCount} uses</span>
                        </div>
                        <h3 className="font-semibold mb-1">{template.name}</h3>
                        <p className="text-sm text-muted-foreground mb-3">{template.description}</p>
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Updated: {template.lastUpdated}</span>
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" data-testid={`button-copy-template-${template.id}`}>
                              <Copy className="w-4 h-4" />
                            </Button>
                            <Button variant="ghost" size="icon" data-testid={`button-view-template-${template.id}`}>
                              <Eye className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
              </div>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-create-template">
                  <FileText className="w-4 h-4 mr-2" />
                  Create Template
                </Button>
                <Button variant="outline" data-testid="button-import-template">
                  <Download className="w-4 h-4 mr-2" />
                  Import Template
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="enforcement" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="w-5 h-5" />
                Policy Enforcement Actions Log
              </CardTitle>
              <CardDescription>Audit trail of automated and manual policy enforcement actions</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Triggered By</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {enforcementActions.map((action) => (
                    <TableRow key={action.id} data-testid={`row-enforcement-${action.id}`}>
                      <TableCell className="text-muted-foreground">{formatTimeAgo(action.timestamp)}</TableCell>
                      <TableCell className="font-medium">{action.action}</TableCell>
                      <TableCell>{action.target}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{action.triggeredBy}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge className={
                          action.result === "success" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" :
                          action.result === "pending" ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400" :
                          "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                        }>
                          {action.result.charAt(0).toUpperCase() + action.result.slice(1)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-xs truncate">{action.details}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="button-export-enforcement-log">
                  <Download className="w-4 h-4 mr-2" />
                  Export Log
                </Button>
                <Button variant="outline" data-testid="button-configure-automation">
                  <Settings className="w-4 h-4 mr-2" />
                  Configure Automation
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
