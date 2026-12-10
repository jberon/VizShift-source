import { useState, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { QmcSecurityRulesTranslateResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Shield,
  Upload,
  FileJson,
  Plus,
  Trash2,
  Download,
  Copy,
  CheckCircle,
  XCircle,
  AlertTriangle,
  HelpCircle,
  Users,
  Folder,
  Eye,
  Key,
  Database,
  Clock,
  Lock,
  Settings,
  ArrowRight,
  FileText,
  Building2,
  RefreshCw,
  Search,
  Filter,
  ClipboardCheck,
  ShieldCheck,
  Layers,
  Server,
  Network,
  Tag,
  Calendar,
} from "lucide-react";

interface QmcSecurityRule {
  id: string;
  name: string;
  category: "stream" | "hub" | "custom_property" | "license" | "content_library" | "data_connection" | "load_balancing";
  resourceFilter: string;
  conditions: {
    userAttribute?: string;
    group?: string;
    customProperty?: string;
    value?: string;
  }[];
  actions: ("read" | "create" | "update" | "delete" | "export" | "publish" | "change_owner" | "change_role")[];
  status: "enabled" | "disabled";
  description?: string;
  mappingStatus?: "direct" | "manual" | "no_equivalent" | "gap";
  powerBiMapping?: string;
}

interface RbacMapping {
  qlikConcept: string;
  powerBiEquivalent: string;
  mappingType: "direct" | "partial" | "manual" | "none";
  notes: string;
}

interface ComplianceItem {
  id: string;
  category: string;
  requirement: string;
  status: "complete" | "in_progress" | "not_started";
  notes: string;
}

const sampleSecurityRules: QmcSecurityRule[] = [
  {
    id: "1",
    name: "Finance Stream Read Access",
    category: "stream",
    resourceFilter: "Stream_Finance",
    conditions: [
      { group: "Domain\\FinanceTeam" },
      { userAttribute: "department", value: "Finance" }
    ],
    actions: ["read", "export"],
    status: "enabled",
    description: "Grants read and export access to Finance stream apps",
    mappingStatus: "direct",
    powerBiMapping: "Finance Workspace - Viewer role"
  },
  {
    id: "2",
    name: "Sales Department Full Access",
    category: "stream",
    resourceFilter: "Stream_Sales",
    conditions: [
      { group: "Domain\\SalesManagers" },
      { customProperty: "AccessLevel", value: "Full" }
    ],
    actions: ["read", "create", "update", "delete", "publish"],
    status: "enabled",
    description: "Full access for sales managers to Sales stream",
    mappingStatus: "direct",
    powerBiMapping: "Sales Workspace - Contributor role"
  },
  {
    id: "3",
    name: "Hub Visibility Rule",
    category: "hub",
    resourceFilter: "*",
    conditions: [
      { userAttribute: "userType", value: "internal" }
    ],
    actions: ["read"],
    status: "enabled",
    description: "Controls hub visibility for internal users",
    mappingStatus: "manual",
    powerBiMapping: "Power BI App distribution settings"
  },
  {
    id: "4",
    name: "Department Custom Property",
    category: "custom_property",
    resourceFilter: "CustomProperty_Department",
    conditions: [
      { customProperty: "Department", value: "@Department" }
    ],
    actions: ["read"],
    status: "enabled",
    description: "Dynamic department-based filtering",
    mappingStatus: "manual",
    powerBiMapping: "Sensitivity labels with Azure AD attributes"
  },
  {
    id: "5",
    name: "Professional License Access",
    category: "license",
    resourceFilter: "License_Professional",
    conditions: [
      { group: "Domain\\PowerUsers" }
    ],
    actions: ["read", "create", "update"],
    status: "enabled",
    description: "Professional license allocation rule",
    mappingStatus: "no_equivalent",
    powerBiMapping: "Power BI Pro/Premium Per User licensing"
  },
  {
    id: "6",
    name: "Content Library Management",
    category: "content_library",
    resourceFilter: "Library_Corporate",
    conditions: [
      { group: "Domain\\ContentAdmins" }
    ],
    actions: ["read", "create", "update", "delete"],
    status: "enabled",
    description: "Manage corporate content library",
    mappingStatus: "manual",
    powerBiMapping: "Organizational content packs / Template apps"
  },
  {
    id: "7",
    name: "Data Connection Security",
    category: "data_connection",
    resourceFilter: "Connection_Production",
    conditions: [
      { group: "Domain\\DataEngineers" },
      { userAttribute: "securityClearance", value: "high" }
    ],
    actions: ["read", "update"],
    status: "enabled",
    description: "Production database connection access",
    mappingStatus: "gap",
    powerBiMapping: "Gateway data source permissions + Azure Key Vault"
  },
  {
    id: "8",
    name: "Load Balancing Rules",
    category: "load_balancing",
    resourceFilter: "Engine_Cluster",
    conditions: [
      { customProperty: "LoadBalanceGroup", value: "HighPriority" }
    ],
    actions: ["read"],
    status: "enabled",
    description: "High priority load balancing assignment",
    mappingStatus: "no_equivalent",
    powerBiMapping: "Premium capacity resource governance"
  },
  {
    id: "9",
    name: "Time-Based Executive Access",
    category: "stream",
    resourceFilter: "Stream_Executive",
    conditions: [
      { group: "Domain\\Executives" },
      { customProperty: "ValidFrom", value: "businessHours" }
    ],
    actions: ["read", "export"],
    status: "enabled",
    description: "Executive access during business hours only",
    mappingStatus: "gap",
    powerBiMapping: "Conditional Access policies in Azure AD"
  },
  {
    id: "10",
    name: "Role-Based Admin Access",
    category: "stream",
    resourceFilter: "*",
    conditions: [
      { userAttribute: "roles", value: "RootAdmin" }
    ],
    actions: ["read", "create", "update", "delete", "export", "publish", "change_owner", "change_role"],
    status: "enabled",
    description: "Full administrative access for root admins",
    mappingStatus: "direct",
    powerBiMapping: "Power BI Admin role + Workspace Admin"
  }
];

const rbacMappings: RbacMapping[] = [
  { qlikConcept: "Qlik Streams", powerBiEquivalent: "Power BI Workspaces", mappingType: "direct", notes: "1:1 mapping for content organization" },
  { qlikConcept: "User Directory Groups", powerBiEquivalent: "Azure AD Groups", mappingType: "direct", notes: "Sync via Azure AD Connect" },
  { qlikConcept: "Custom Properties", powerBiEquivalent: "Sensitivity Labels", mappingType: "partial", notes: "Limited to classification-based properties" },
  { qlikConcept: "Section Access", powerBiEquivalent: "Row-Level Security (RLS)", mappingType: "direct", notes: "DAX-based equivalent" },
  { qlikConcept: "License Rules", powerBiEquivalent: "License Assignment Groups", mappingType: "manual", notes: "Requires Azure AD group-based licensing" },
  { qlikConcept: "Hub Access Rules", powerBiEquivalent: "App Distribution", mappingType: "partial", notes: "Limited to org-wide or specific users" },
  { qlikConcept: "Security Rules Engine", powerBiEquivalent: "Azure AD + Workspace Roles", mappingType: "manual", notes: "Combined approach needed" },
  { qlikConcept: "Data Connection Rules", powerBiEquivalent: "Gateway Permissions", mappingType: "partial", notes: "Less granular control in Power BI" },
];

const complianceChecklist: ComplianceItem[] = [
  { id: "1", category: "Identity", requirement: "Map all Qlik user directories to Azure AD", status: "not_started", notes: "" },
  { id: "2", category: "Identity", requirement: "Sync group memberships to Azure AD groups", status: "not_started", notes: "" },
  { id: "3", category: "Identity", requirement: "Configure SSO with Azure AD", status: "not_started", notes: "" },
  { id: "4", category: "Access Control", requirement: "Create workspace structure matching streams", status: "not_started", notes: "" },
  { id: "5", category: "Access Control", requirement: "Assign workspace roles based on Qlik permissions", status: "not_started", notes: "" },
  { id: "6", category: "Access Control", requirement: "Configure Power BI App distribution", status: "not_started", notes: "" },
  { id: "7", category: "Data Security", requirement: "Convert Section Access to RLS", status: "not_started", notes: "" },
  { id: "8", category: "Data Security", requirement: "Apply sensitivity labels to datasets", status: "not_started", notes: "" },
  { id: "9", category: "Data Security", requirement: "Configure gateway data source permissions", status: "not_started", notes: "" },
  { id: "10", category: "Governance", requirement: "Set up audit logging", status: "not_started", notes: "" },
  { id: "11", category: "Governance", requirement: "Configure data loss prevention policies", status: "not_started", notes: "" },
  { id: "12", category: "Governance", requirement: "Establish workspace governance policy", status: "not_started", notes: "" },
];

const categoryLabels: Record<string, { label: string; icon: typeof Shield }> = {
  stream: { label: "Stream Rules", icon: Folder },
  hub: { label: "Hub Rules", icon: Eye },
  custom_property: { label: "Custom Properties", icon: Tag },
  license: { label: "License Rules", icon: Key },
  content_library: { label: "Content Library", icon: Layers },
  data_connection: { label: "Data Connections", icon: Database },
  load_balancing: { label: "Load Balancing", icon: Server },
};

const actionLabels: Record<string, string> = {
  read: "Read",
  create: "Create",
  update: "Update",
  delete: "Delete",
  export: "Export",
  publish: "Publish",
  change_owner: "Change Owner",
  change_role: "Change Role",
};

const mappingStatusConfig: Record<string, { label: string; color: string; icon: typeof CheckCircle }> = {
  direct: { label: "Direct Mapping", color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", icon: CheckCircle },
  manual: { label: "Manual Setup", color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400", icon: HelpCircle },
  no_equivalent: { label: "No Equivalent", color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", icon: XCircle },
  gap: { label: "Security Gap", color: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400", icon: AlertTriangle },
};

export default function QmcSecurityRulesExport() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const [rules, setRules] = useState<QmcSecurityRule[]>(sampleSecurityRules);
  const [jsonInput, setJsonInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [complianceItems, setComplianceItems] = useState<ComplianceItem[]>(complianceChecklist);
  const [showAddRuleDialog, setShowAddRuleDialog] = useState(false);
  const [newRule, setNewRule] = useState<Partial<QmcSecurityRule>>({
    name: "",
    category: "stream",
    resourceFilter: "",
    conditions: [],
    actions: [],
    status: "enabled",
    description: "",
  });

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const content = event.target?.result as string;
          setJsonInput(content);
          toast({ title: "File loaded successfully" });
        } catch {
          toast({ title: "Failed to read file", variant: "destructive" });
        }
      };
      reader.readAsText(file);
    }
  };

  const parseJsonInput = () => {
    try {
      const parsed = JSON.parse(jsonInput);
      const newRules = Array.isArray(parsed) ? parsed : [parsed];
      const withIds = newRules.map((r, i) => ({ ...r, id: `imported-${Date.now()}-${i}` }));
      setRules(prev => [...prev, ...withIds]);
      setJsonInput("");
      toast({ title: `Imported ${newRules.length} rules successfully` });
      translateMutation.mutate([...rules, ...withIds]);
    } catch {
      toast({ title: "Invalid JSON format", variant: "destructive" });
    }
  };

  const translateMutation = useMutation({
    mutationFn: async (rulesPayload: QmcSecurityRule[]) => {
      const payload = rulesPayload.map(r => ({
        id: r.id,
        name: r.name,
        category: r.category,
        resourceFilter: r.resourceFilter,
        conditions: r.conditions,
        actions: r.actions,
        status: r.status,
        description: r.description,
      }));
      const res = await apiRequest("POST", "/api/analytics/qmc-security-rules-translate", { rules: payload });
      return (await res.json()) as QmcSecurityRulesTranslateResult;
    },
    onSuccess: (data) => {
      setTranslateResult(data);
      toast({
        title: "Translation complete",
        description: `${data.summary.workspacesNeeded} workspace${data.summary.workspacesNeeded === 1 ? "" : "s"} planned, ${data.summary.gaps} gap${data.summary.gaps === 1 ? "" : "s"} flagged.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Translation failed", description: err.message, variant: "destructive" });
    },
  });

  const [translateResult, setTranslateResult] = useState<QmcSecurityRulesTranslateResult | null>(null);
  const handleTranslate = () => translateMutation.mutate(rules);
  void translateResult;
  void handleTranslate;

  const addNewRule = () => {
    if (!newRule.name || !newRule.resourceFilter) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    const rule: QmcSecurityRule = {
      id: `manual-${Date.now()}`,
      name: newRule.name,
      category: newRule.category as QmcSecurityRule["category"],
      resourceFilter: newRule.resourceFilter,
      conditions: newRule.conditions || [],
      actions: (newRule.actions || []) as QmcSecurityRule["actions"],
      status: newRule.status as "enabled" | "disabled",
      description: newRule.description,
    };
    setRules(prev => [...prev, rule]);
    setShowAddRuleDialog(false);
    setNewRule({
      name: "",
      category: "stream",
      resourceFilter: "",
      conditions: [],
      actions: [],
      status: "enabled",
      description: "",
    });
    toast({ title: "Rule added successfully" });
  };

  const deleteRule = (id: string) => {
    setRules(prev => prev.filter(r => r.id !== id));
    toast({ title: "Rule deleted" });
  };

  const toggleRuleStatus = (id: string) => {
    setRules(prev => prev.map(r => 
      r.id === id ? { ...r, status: r.status === "enabled" ? "disabled" : "enabled" } : r
    ));
  };

  const updateComplianceStatus = (id: string, status: ComplianceItem["status"]) => {
    setComplianceItems(prev => prev.map(item =>
      item.id === id ? { ...item, status } : item
    ));
  };

  const exportRbacPlan = () => {
    const plan = {
      exportDate: new Date().toISOString(),
      rules: rules,
      rbacMappings: rbacMappings,
      complianceChecklist: complianceItems,
      summary: {
        totalRules: rules.length,
        directMappings: rules.filter(r => r.mappingStatus === "direct").length,
        manualSetup: rules.filter(r => r.mappingStatus === "manual").length,
        noEquivalent: rules.filter(r => r.mappingStatus === "no_equivalent").length,
        securityGaps: rules.filter(r => r.mappingStatus === "gap").length,
      }
    };
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rbac-implementation-plan-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "RBAC implementation plan exported" });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const filteredRules = rules.filter(rule => {
    const matchesSearch = rule.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      rule.resourceFilter.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = categoryFilter === "all" || rule.category === categoryFilter;
    const matchesStatus = statusFilter === "all" || rule.status === statusFilter;
    return matchesSearch && matchesCategory && matchesStatus;
  });

  const stats = {
    total: rules.length,
    enabled: rules.filter(r => r.status === "enabled").length,
    directMappings: rules.filter(r => r.mappingStatus === "direct").length,
    manualSetup: rules.filter(r => r.mappingStatus === "manual").length,
    noEquivalent: rules.filter(r => r.mappingStatus === "no_equivalent").length,
    gaps: rules.filter(r => r.mappingStatus === "gap").length,
  };

  const complianceProgress = Math.round(
    (complianceItems.filter(i => i.status === "complete").length / complianceItems.length) * 100
  );

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Shield className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>QMC Security Rules Export</CardTitle>
            <CardDescription>
              Enable Demo Mode to analyze QMC security rules and map them to Power BI RBAC.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Export and analyze Qlik Management Console security rules for migration to Power BI role-based access control.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-primary/10 rounded-lg">
          <Shield className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">QMC Security Rules Export</h1>
          <p className="text-muted-foreground">Analyze and map Qlik security rules to Power BI RBAC</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20">
            <Shield className="w-3 h-3 mr-1" />
            {stats.total} Rules
          </Badge>
          <Button variant="outline" onClick={exportRbacPlan} data-testid="button-export-plan">
            <Download className="w-4 h-4 mr-2" />
            Export RBAC Plan
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Shield className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-total-rules">{stats.total}</p>
                <p className="text-xs text-muted-foreground">Total Rules</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <CheckCircle className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-enabled-rules">{stats.enabled}</p>
                <p className="text-xs text-muted-foreground">Enabled</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <ArrowRight className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-direct-mappings">{stats.directMappings}</p>
                <p className="text-xs text-muted-foreground">Direct Map</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-yellow-500/10 rounded-lg">
                <HelpCircle className="w-5 h-5 text-yellow-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-manual-setup">{stats.manualSetup}</p>
                <p className="text-xs text-muted-foreground">Manual Setup</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <XCircle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-no-equivalent">{stats.noEquivalent}</p>
                <p className="text-xs text-muted-foreground">No Equivalent</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-orange-500/10 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-orange-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-security-gaps">{stats.gaps}</p>
                <p className="text-xs text-muted-foreground">Gaps</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="rules" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="rules" data-testid="tab-rules">
            <Shield className="w-4 h-4 mr-2" />
            Security Rules
          </TabsTrigger>
          <TabsTrigger value="import" data-testid="tab-import">
            <Upload className="w-4 h-4 mr-2" />
            Import Rules
          </TabsTrigger>
          <TabsTrigger value="mapping" data-testid="tab-mapping">
            <ArrowRight className="w-4 h-4 mr-2" />
            RBAC Mapping
          </TabsTrigger>
          <TabsTrigger value="analysis" data-testid="tab-analysis">
            <Search className="w-4 h-4 mr-2" />
            Migration Analysis
          </TabsTrigger>
          <TabsTrigger value="compliance" data-testid="tab-compliance">
            <ClipboardCheck className="w-4 h-4 mr-2" />
            Compliance Checklist
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Shield className="w-5 h-5" />
                    QMC Security Rules
                  </CardTitle>
                  <CardDescription>View and manage imported security rules</CardDescription>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder="Search rules..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="pl-9 w-48"
                      data-testid="input-search-rules"
                    />
                  </div>
                  <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                    <SelectTrigger className="w-40" data-testid="select-category-filter">
                      <SelectValue placeholder="Category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Categories</SelectItem>
                      {Object.entries(categoryLabels).map(([key, { label }]) => (
                        <SelectItem key={key} value={key}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-32" data-testid="select-status-filter">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="enabled">Enabled</SelectItem>
                      <SelectItem value="disabled">Disabled</SelectItem>
                    </SelectContent>
                  </Select>
                  <Dialog open={showAddRuleDialog} onOpenChange={setShowAddRuleDialog}>
                    <DialogTrigger asChild>
                      <Button data-testid="button-add-rule">
                        <Plus className="w-4 h-4 mr-2" />
                        Add Rule
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-lg">
                      <DialogHeader>
                        <DialogTitle>Add Security Rule</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 pt-4">
                        <div>
                          <Label>Rule Name *</Label>
                          <Input
                            value={newRule.name}
                            onChange={(e) => setNewRule(prev => ({ ...prev, name: e.target.value }))}
                            placeholder="e.g., Finance Stream Access"
                            data-testid="input-rule-name"
                          />
                        </div>
                        <div>
                          <Label>Category</Label>
                          <Select
                            value={newRule.category}
                            onValueChange={(v) => setNewRule(prev => ({ ...prev, category: v as QmcSecurityRule["category"] }))}
                          >
                            <SelectTrigger data-testid="select-rule-category">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(categoryLabels).map(([key, { label }]) => (
                                <SelectItem key={key} value={key}>{label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Resource Filter *</Label>
                          <Input
                            value={newRule.resourceFilter}
                            onChange={(e) => setNewRule(prev => ({ ...prev, resourceFilter: e.target.value }))}
                            placeholder="e.g., Stream_Finance"
                            data-testid="input-resource-filter"
                          />
                        </div>
                        <div>
                          <Label>Description</Label>
                          <Textarea
                            value={newRule.description}
                            onChange={(e) => setNewRule(prev => ({ ...prev, description: e.target.value }))}
                            placeholder="Rule description..."
                            data-testid="textarea-rule-description"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <Label>Status</Label>
                          <div className="flex items-center gap-2">
                            <span className="text-sm text-muted-foreground">Disabled</span>
                            <Switch
                              checked={newRule.status === "enabled"}
                              onCheckedChange={(checked) => setNewRule(prev => ({ ...prev, status: checked ? "enabled" : "disabled" }))}
                              data-testid="switch-rule-status"
                            />
                            <span className="text-sm text-muted-foreground">Enabled</span>
                          </div>
                        </div>
                        <Button onClick={addNewRule} className="w-full" data-testid="button-save-rule">
                          Add Rule
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Rule Name</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Resource Filter</TableHead>
                      <TableHead>Conditions</TableHead>
                      <TableHead>Actions</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Mapping</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRules.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8">
                          <Shield className="mx-auto h-12 w-12 text-muted-foreground" />
                          <p className="mt-2 text-muted-foreground">No rules found</p>
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredRules.map((rule) => {
                        const CategoryIcon = categoryLabels[rule.category]?.icon || Shield;
                        const mappingConfig = rule.mappingStatus ? mappingStatusConfig[rule.mappingStatus] : null;
                        const MappingIcon = mappingConfig?.icon || HelpCircle;
                        return (
                          <TableRow key={rule.id} data-testid={`row-rule-${rule.id}`}>
                            <TableCell>
                              <div>
                                <p className="font-medium">{rule.name}</p>
                                {rule.description && (
                                  <p className="text-xs text-muted-foreground">{rule.description}</p>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="flex items-center gap-1 w-fit">
                                <CategoryIcon className="w-3 h-3" />
                                {categoryLabels[rule.category]?.label || rule.category}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <code className="text-xs bg-muted px-2 py-1 rounded">{rule.resourceFilter}</code>
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1">
                                {rule.conditions.map((cond, idx) => (
                                  <div key={idx} className="text-xs">
                                    {cond.group && <Badge variant="secondary" className="text-xs">{cond.group}</Badge>}
                                    {cond.userAttribute && (
                                      <span className="text-muted-foreground">{cond.userAttribute}={cond.value}</span>
                                    )}
                                    {cond.customProperty && (
                                      <span className="text-muted-foreground">{cond.customProperty}={cond.value}</span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                {rule.actions.map((action) => (
                                  <Badge key={action} variant="outline" className="text-xs">
                                    {actionLabels[action]}
                                  </Badge>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge className={rule.status === "enabled" 
                                ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" 
                                : "bg-gray-100 text-gray-600 dark:bg-gray-800/50 dark:text-gray-400"
                              }>
                                {rule.status === "enabled" ? "Enabled" : "Disabled"}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {mappingConfig && (
                                <Badge className={mappingConfig.color}>
                                  <MappingIcon className="w-3 h-3 mr-1" />
                                  {mappingConfig.label}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => toggleRuleStatus(rule.id)}
                                  data-testid={`button-toggle-${rule.id}`}
                                >
                                  {rule.status === "enabled" ? (
                                    <CheckCircle className="w-4 h-4 text-green-500" />
                                  ) : (
                                    <XCircle className="w-4 h-4 text-gray-400" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => copyToClipboard(JSON.stringify(rule, null, 2))}
                                  data-testid={`button-copy-${rule.id}`}
                                >
                                  <Copy className="w-4 h-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => deleteRule(rule.id)}
                                  data-testid={`button-delete-${rule.id}`}
                                >
                                  <Trash2 className="w-4 h-4 text-destructive" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="import" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileJson className="w-5 h-5" />
                  Paste JSON
                </CardTitle>
                <CardDescription>Paste QMC security rules export JSON</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Textarea
                  placeholder={`Paste QMC security rules JSON here...

Example format:
[
  {
    "name": "Stream Access Rule",
    "category": "stream",
    "resourceFilter": "Stream_*",
    "conditions": [{ "group": "Domain\\\\Users" }],
    "actions": ["read"],
    "status": "enabled"
  }
]`}
                  value={jsonInput}
                  onChange={(e) => setJsonInput(e.target.value)}
                  className="min-h-[300px] font-mono text-sm"
                  data-testid="textarea-json-input"
                />
                <Button
                  onClick={parseJsonInput}
                  disabled={!jsonInput.trim()}
                  className="w-full"
                  data-testid="button-parse-json"
                >
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Parse and Import
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Upload className="w-5 h-5" />
                  Upload File
                </CardTitle>
                <CardDescription>Upload a JSON file with security rules</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div
                  className="border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover-elevate"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="dropzone-upload"
                >
                  <Upload className="mx-auto h-12 w-12 text-muted-foreground" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Click to upload or drag and drop
                  </p>
                  <p className="text-xs text-muted-foreground">JSON files only</p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json"
                    onChange={handleFileUpload}
                    className="hidden"
                    data-testid="input-file-upload"
                  />
                </div>
                
                <div className="space-y-3">
                  <h4 className="font-medium">Expected Format</h4>
                  <div className="bg-muted rounded-md p-3 text-sm font-mono">
                    <pre>{`{
  "securityRules": [
    {
      "name": "Rule Name",
      "category": "stream|hub|...",
      "resourceFilter": "...",
      "conditions": [...],
      "actions": [...],
      "status": "enabled|disabled"
    }
  ]
}`}</pre>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="w-5 h-5" />
                Manual Rule Entry
              </CardTitle>
              <CardDescription>Add rules manually if you don't have an export file</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <Label>Rule Name</Label>
                  <Input placeholder="Rule name" data-testid="input-manual-name" />
                </div>
                <div>
                  <Label>Category</Label>
                  <Select defaultValue="stream">
                    <SelectTrigger data-testid="select-manual-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(categoryLabels).map(([key, { label }]) => (
                        <SelectItem key={key} value={key}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Resource Filter</Label>
                  <Input placeholder="Stream_*" data-testid="input-manual-filter" />
                </div>
                <div className="flex items-end">
                  <Button className="w-full" data-testid="button-manual-add">
                    <Plus className="w-4 h-4 mr-2" />
                    Add Rule
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mapping" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowRight className="w-5 h-5" />
                Power BI RBAC Mapping Reference
              </CardTitle>
              <CardDescription>How Qlik security concepts map to Power BI</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Qlik Concept</TableHead>
                    <TableHead>Power BI Equivalent</TableHead>
                    <TableHead>Mapping Type</TableHead>
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rbacMappings.map((mapping, idx) => (
                    <TableRow key={idx} data-testid={`row-mapping-${idx}`}>
                      <TableCell className="font-medium">{mapping.qlikConcept}</TableCell>
                      <TableCell>{mapping.powerBiEquivalent}</TableCell>
                      <TableCell>
                        <Badge className={
                          mapping.mappingType === "direct" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" :
                          mapping.mappingType === "partial" ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400" :
                          mapping.mappingType === "manual" ? "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" :
                          "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                        }>
                          {mapping.mappingType === "direct" ? "Direct" :
                           mapping.mappingType === "partial" ? "Partial" :
                           mapping.mappingType === "manual" ? "Manual" : "None"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{mapping.notes}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Folder className="w-5 h-5" />
                  Streams → Workspaces
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Qlik Streams map directly to Power BI Workspaces. Each stream becomes a workspace with corresponding role assignments.
                </p>
                <div className="bg-muted rounded-md p-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant="outline">Stream_Finance</Badge>
                    <ArrowRight className="w-4 h-4" />
                    <Badge>Finance Workspace</Badge>
                  </div>
                </div>
                <ul className="text-sm space-y-1">
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Viewer access → Workspace Viewer role
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Publish access → Workspace Contributor role
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Full access → Workspace Admin role
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5" />
                  User Attributes → Azure AD
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Qlik user directory attributes map to Azure AD group memberships and custom attributes.
                </p>
                <div className="bg-muted rounded-md p-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant="outline">NTNAME</Badge>
                    <ArrowRight className="w-4 h-4" />
                    <Badge>Azure AD UPN</Badge>
                  </div>
                </div>
                <ul className="text-sm space-y-1">
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    LDAP groups → Azure AD security groups
                  </li>
                  <li className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-yellow-500" />
                    Custom attributes → Extension attributes
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Tag className="w-5 h-5" />
                  Custom Properties → Sensitivity Labels
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Classification-based custom properties can be mapped to Microsoft sensitivity labels.
                </p>
                <div className="bg-muted rounded-md p-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant="outline">DataClass=Confidential</Badge>
                    <ArrowRight className="w-4 h-4" />
                    <Badge>Confidential Label</Badge>
                  </div>
                </div>
                <ul className="text-sm space-y-1">
                  <li className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-yellow-500" />
                    Limited to classification properties
                  </li>
                  <li className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-blue-500" />
                    Requires Microsoft 365 E5 or equivalent
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="w-5 h-5" />
                  Section Access → RLS
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Qlik Section Access translates to Power BI Row-Level Security with DAX filters.
                </p>
                <div className="bg-muted rounded-md p-3 font-mono text-xs">
                  <p>// Power BI RLS equivalent</p>
                  <p>[Department] = USERPRINCIPALNAME()</p>
                </div>
                <ul className="text-sm space-y-1">
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    USER/USERID → USERPRINCIPALNAME()
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    REDUCTION → Table filter
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="analysis" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CheckCircle className="w-5 h-5 text-green-500" />
                  Direct Mappings ({stats.directMappings})
                </CardTitle>
                <CardDescription>Rules that map directly to Power BI RBAC</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {rules.filter(r => r.mappingStatus === "direct").map((rule) => (
                    <div key={rule.id} className="p-3 border rounded-md" data-testid={`card-direct-${rule.id}`}>
                      <div className="flex items-center justify-between">
                        <p className="font-medium">{rule.name}</p>
                        <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">Ready</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">{rule.powerBiMapping}</p>
                    </div>
                  ))}
                  {rules.filter(r => r.mappingStatus === "direct").length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">No direct mappings found</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <HelpCircle className="w-5 h-5 text-yellow-500" />
                  Manual Setup Required ({stats.manualSetup})
                </CardTitle>
                <CardDescription>Rules requiring manual configuration in Power BI</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {rules.filter(r => r.mappingStatus === "manual").map((rule) => (
                    <div key={rule.id} className="p-3 border rounded-md" data-testid={`card-manual-${rule.id}`}>
                      <div className="flex items-center justify-between">
                        <p className="font-medium">{rule.name}</p>
                        <Badge className="bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400">Manual</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">{rule.powerBiMapping}</p>
                    </div>
                  ))}
                  {rules.filter(r => r.mappingStatus === "manual").length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">No manual setup rules found</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <XCircle className="w-5 h-5 text-red-500" />
                  No Power BI Equivalent ({stats.noEquivalent})
                </CardTitle>
                <CardDescription>Rules with no direct Power BI equivalent</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {rules.filter(r => r.mappingStatus === "no_equivalent").map((rule) => (
                    <div key={rule.id} className="p-3 border rounded-md" data-testid={`card-noequiv-${rule.id}`}>
                      <div className="flex items-center justify-between">
                        <p className="font-medium">{rule.name}</p>
                        <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">No Equiv</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">{rule.powerBiMapping}</p>
                    </div>
                  ))}
                  {rules.filter(r => r.mappingStatus === "no_equivalent").length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">All rules have equivalents</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-orange-500" />
                  Security Gaps ({stats.gaps})
                </CardTitle>
                <CardDescription>Security gaps that need to be addressed</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {rules.filter(r => r.mappingStatus === "gap").map((rule) => (
                    <div key={rule.id} className="p-3 border rounded-md border-orange-200 dark:border-orange-800" data-testid={`card-gap-${rule.id}`}>
                      <div className="flex items-center justify-between">
                        <p className="font-medium">{rule.name}</p>
                        <Badge className="bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">Gap</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">{rule.powerBiMapping}</p>
                    </div>
                  ))}
                  {rules.filter(r => r.mappingStatus === "gap").length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">No security gaps identified</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="w-5 h-5" />
                Rules by Category
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full">
                {Object.entries(categoryLabels).map(([key, { label, icon: Icon }]) => {
                  const categoryRules = rules.filter(r => r.category === key);
                  return (
                    <AccordionItem key={key} value={key}>
                      <AccordionTrigger className="hover:no-underline" data-testid={`accordion-${key}`}>
                        <div className="flex items-center gap-2">
                          <Icon className="w-4 h-4" />
                          <span>{label}</span>
                          <Badge variant="secondary">{categoryRules.length}</Badge>
                        </div>
                      </AccordionTrigger>
                      <AccordionContent>
                        <div className="space-y-2 pt-2">
                          {categoryRules.length === 0 ? (
                            <p className="text-sm text-muted-foreground">No rules in this category</p>
                          ) : (
                            categoryRules.map((rule) => (
                              <div key={rule.id} className="flex items-center justify-between p-2 bg-muted rounded-md">
                                <div>
                                  <p className="font-medium text-sm">{rule.name}</p>
                                  <p className="text-xs text-muted-foreground">{rule.resourceFilter}</p>
                                </div>
                                <Badge className={rule.status === "enabled" 
                                  ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" 
                                  : "bg-gray-100 text-gray-600 dark:bg-gray-800/50 dark:text-gray-400"
                                }>
                                  {rule.status}
                                </Badge>
                              </div>
                            ))
                          )}
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  );
                })}
              </Accordion>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="compliance" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ClipboardCheck className="w-5 h-5" />
                    Security Migration Compliance Checklist
                  </CardTitle>
                  <CardDescription>Track compliance requirements for security migration</CardDescription>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="text-2xl font-bold" data-testid="text-compliance-progress">{complianceProgress}%</p>
                    <p className="text-xs text-muted-foreground">Complete</p>
                  </div>
                  <Progress value={complianceProgress} className="w-32" />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                {["Identity", "Access Control", "Data Security", "Governance"].map((category) => (
                  <div key={category}>
                    <h4 className="font-semibold mb-3 flex items-center gap-2">
                      {category === "Identity" && <Users className="w-4 h-4" />}
                      {category === "Access Control" && <Lock className="w-4 h-4" />}
                      {category === "Data Security" && <Shield className="w-4 h-4" />}
                      {category === "Governance" && <Building2 className="w-4 h-4" />}
                      {category}
                    </h4>
                    <div className="space-y-2">
                      {complianceItems.filter(i => i.category === category).map((item) => (
                        <div key={item.id} className="flex items-center justify-between p-3 border rounded-md" data-testid={`compliance-item-${item.id}`}>
                          <div className="flex items-center gap-3">
                            <Checkbox
                              checked={item.status === "complete"}
                              onCheckedChange={(checked) => updateComplianceStatus(item.id, checked ? "complete" : "not_started")}
                              data-testid={`checkbox-compliance-${item.id}`}
                            />
                            <span className={item.status === "complete" ? "line-through text-muted-foreground" : ""}>
                              {item.requirement}
                            </span>
                          </div>
                          <Select
                            value={item.status}
                            onValueChange={(v) => updateComplianceStatus(item.id, v as ComplianceItem["status"])}
                          >
                            <SelectTrigger className="w-36" data-testid={`select-compliance-status-${item.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="not_started">Not Started</SelectItem>
                              <SelectItem value="in_progress">In Progress</SelectItem>
                              <SelectItem value="complete">Complete</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5" />
                Security Best Practices
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 border rounded-md">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Principle of Least Privilege
                  </h4>
                  <p className="text-sm text-muted-foreground">
                    Assign the minimum permissions necessary. Start with Viewer roles and escalate only as needed.
                  </p>
                </div>
                <div className="p-4 border rounded-md">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Use Security Groups
                  </h4>
                  <p className="text-sm text-muted-foreground">
                    Always assign permissions to Azure AD groups rather than individual users for easier management.
                  </p>
                </div>
                <div className="p-4 border rounded-md">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Test RLS Thoroughly
                  </h4>
                  <p className="text-sm text-muted-foreground">
                    Use "View as Role" feature in Power BI Desktop to test RLS before publishing to production.
                  </p>
                </div>
                <div className="p-4 border rounded-md">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Document All Mappings
                  </h4>
                  <p className="text-sm text-muted-foreground">
                    Maintain detailed documentation of how each Qlik rule was translated to Power BI RBAC.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
