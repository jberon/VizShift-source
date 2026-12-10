import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { SensitivityLabelsMapResult, SensitivityIndustry } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import {
  Shield,
  ArrowRight,
  ArrowDown,
  Copy,
  Download,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Users,
  Building2,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Info,
  Lightbulb,
  BookOpen,
  Settings,
  Key,
  Globe,
  ShieldCheck,
  ShieldAlert,
  Database,
  FileWarning,
  ExternalLink
} from "lucide-react";

interface SensitivityLabel {
  id: string;
  name: string;
  level: number;
  color: string;
  description: string;
  encryption: boolean;
  watermark: boolean;
  preventCopy: boolean;
  preventPrint: boolean;
  preventExport: boolean;
  accessControl: "open" | "internal" | "restricted" | "confidential";
  parentLabel?: string;
}

interface SectionAccessMapping {
  qlikAccess: string;
  sensitivityLabel: string;
  notes: string;
  category: string;
}

interface IndustryTemplate {
  id: string;
  name: string;
  industry: string;
  description: string;
  labels: SensitivityLabel[];
  regulations: string[];
}

const defaultLabels: SensitivityLabel[] = [
  {
    id: "public",
    name: "Public",
    level: 1,
    color: "bg-green-500",
    description: "Information intended for public disclosure",
    encryption: false,
    watermark: false,
    preventCopy: false,
    preventPrint: false,
    preventExport: false,
    accessControl: "open"
  },
  {
    id: "internal",
    name: "Internal/General",
    level: 2,
    color: "bg-blue-500",
    description: "Information for internal use within the organization",
    encryption: false,
    watermark: false,
    preventCopy: false,
    preventPrint: false,
    preventExport: false,
    accessControl: "internal"
  },
  {
    id: "confidential",
    name: "Confidential",
    level: 3,
    color: "bg-yellow-500",
    description: "Sensitive business information requiring protection",
    encryption: true,
    watermark: true,
    preventCopy: true,
    preventPrint: false,
    preventExport: true,
    accessControl: "restricted"
  },
  {
    id: "highly-confidential",
    name: "Highly Confidential/Restricted",
    level: 4,
    color: "bg-red-500",
    description: "Critical data with strict access controls",
    encryption: true,
    watermark: true,
    preventCopy: true,
    preventPrint: true,
    preventExport: true,
    accessControl: "confidential"
  }
];

const sectionAccessMappings: SectionAccessMapping[] = [
  { qlikAccess: "ACCESS = ADMIN", sensitivityLabel: "Highly Confidential", notes: "Full administrative access requires highest protection level", category: "Access Type" },
  { qlikAccess: "ACCESS = USER", sensitivityLabel: "Internal/General", notes: "Standard user access maps to internal classification", category: "Access Type" },
  { qlikAccess: "USERID('*')", sensitivityLabel: "Public", notes: "Wildcard access typically indicates public data", category: "User Patterns" },
  { qlikAccess: "USERID('Domain\\*')", sensitivityLabel: "Internal/General", notes: "Domain-based access suggests internal classification", category: "User Patterns" },
  { qlikAccess: "GROUP('Executives')", sensitivityLabel: "Confidential", notes: "Executive groups often access sensitive data", category: "Group Patterns" },
  { qlikAccess: "GROUP('Finance')", sensitivityLabel: "Highly Confidential", notes: "Financial data requires highest protection", category: "Group Patterns" },
  { qlikAccess: "GROUP('HR')", sensitivityLabel: "Highly Confidential", notes: "HR data contains PII requiring strict controls", category: "Group Patterns" },
  { qlikAccess: "OMIT Field = 'Salary'", sensitivityLabel: "Confidential", notes: "Field omission indicates sensitive column data", category: "Field Restrictions" },
  { qlikAccess: "OMIT Field = 'SSN'", sensitivityLabel: "Highly Confidential", notes: "PII fields require maximum protection", category: "Field Restrictions" },
  { qlikAccess: "REDUCTION Field = *", sensitivityLabel: "Confidential", notes: "Row-level reduction indicates data sensitivity", category: "Data Reduction" },
  { qlikAccess: "NTNAME('*')", sensitivityLabel: "Internal/General", notes: "NT authentication suggests internal users", category: "Authentication" },
  { qlikAccess: "SERIAL = 'CUSTOM'", sensitivityLabel: "Restricted", notes: "Custom serial restrictions for specific access", category: "License Patterns" }
];

const industryTemplates: IndustryTemplate[] = [
  {
    id: "healthcare",
    name: "Healthcare",
    industry: "Healthcare",
    description: "Sensitivity labels for protected health information",
    regulations: ["Healthcare Privacy", "HITECH", "State Privacy Laws"],
    labels: [
      { id: "public-health", name: "Public Health Info", level: 1, color: "bg-green-500", description: "Public health statistics and general information", encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "open" },
      { id: "internal-ops", name: "Internal Operations", level: 2, color: "bg-blue-500", description: "Internal operational data without PHI", encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "internal" },
      { id: "phi-limited", name: "PHI - Limited Dataset", level: 3, color: "bg-yellow-500", description: "Limited dataset with some identifiers removed", encryption: true, watermark: true, preventCopy: true, preventPrint: false, preventExport: true, accessControl: "restricted" },
      { id: "phi-full", name: "PHI - Full Protected", level: 4, color: "bg-red-500", description: "Full PHI requiring maximum security controls", encryption: true, watermark: true, preventCopy: true, preventPrint: true, preventExport: true, accessControl: "confidential" }
    ]
  },
  {
    id: "finance",
    name: "Financial Services",
    industry: "Finance",
    description: "SOX and PCI-DSS compliant labels for financial data",
    regulations: ["SOX", "PCI-DSS", "GLBA", "SEC Rules"],
    labels: [
      { id: "public-financial", name: "Public Financial", level: 1, color: "bg-green-500", description: "Published financial reports and disclosures", encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "open" },
      { id: "internal-financial", name: "Internal Financial", level: 2, color: "bg-blue-500", description: "Internal financial metrics and KPIs", encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "internal" },
      { id: "confidential-financial", name: "Confidential Financial", level: 3, color: "bg-yellow-500", description: "Pre-release financials and forecasts", encryption: true, watermark: true, preventCopy: true, preventPrint: false, preventExport: true, accessControl: "restricted" },
      { id: "pci-restricted", name: "PCI Restricted", level: 4, color: "bg-red-500", description: "Cardholder data and payment information", encryption: true, watermark: true, preventCopy: true, preventPrint: true, preventExport: true, accessControl: "confidential" }
    ]
  },
  {
    id: "general",
    name: "General Business",
    industry: "General",
    description: "Standard enterprise sensitivity labels for general business use",
    regulations: ["GDPR", "CCPA", "Corporate Policy"],
    labels: defaultLabels
  }
];

const purviewIntegrationSteps = [
  {
    step: 1,
    title: "Enable Microsoft Purview in Power BI",
    description: "Navigate to Power BI Admin Portal > Tenant Settings > Information Protection",
    actions: ["Enable 'Apply sensitivity labels from data sources'", "Enable 'Allow users to apply sensitivity labels'"]
  },
  {
    step: 2,
    title: "Configure Label Publishing",
    description: "In Microsoft Purview Compliance Center, create and publish sensitivity labels",
    actions: ["Create sensitivity label hierarchy", "Configure auto-labeling policies", "Publish labels to Power BI"]
  },
  {
    step: 3,
    title: "Set Up Default Labels",
    description: "Configure default sensitivity labels for new Power BI content",
    actions: ["Set mandatory labeling policy", "Configure default label for datasets", "Configure default label for reports"]
  },
  {
    step: 4,
    title: "Configure Label Inheritance",
    description: "Set up how labels flow from data sources to Power BI content",
    actions: ["Enable inheritance from data sources", "Configure downstream inheritance", "Set up label audit logging"]
  },
  {
    step: 5,
    title: "Test and Validate",
    description: "Verify sensitivity labels are working correctly across the organization",
    actions: ["Test label application on sample content", "Verify encryption settings", "Validate access controls"]
  }
];

export default function SensitivityLabelsMapper() {
  const { toast } = useToast();
  const [labels, setLabels] = useState<SensitivityLabel[]>(defaultLabels);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("general");
  const [selectedLabel, setSelectedLabel] = useState<SensitivityLabel | null>(null);
  const [activeTab, setActiveTab] = useState("hierarchy");

  const mapMutation = useMutation({
    mutationFn: async (payload: { sectionAccessRows: string[]; industry: SensitivityIndustry }) => {
      const res = await apiRequest("POST", "/api/analytics/sensitivity-labels-map", payload);
      return (await res.json()) as SensitivityLabelsMapResult;
    },
    onSuccess: (data) => {
      setMapResult(data);
      toast({
        title: "Mapping complete",
        description: `${data.summary.matched}/${data.summary.totalRows} rows matched, highest level ${data.summary.highestLevelAssigned}.`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Mapping failed", description: err.message, variant: "destructive" });
    },
  });
  const [mapResult, setMapResult] = useState<SensitivityLabelsMapResult | null>(null);

  const handleTemplateChange = (templateId: string) => {
    const template = industryTemplates.find(t => t.id === templateId);
    if (template) {
      setLabels(template.labels);
      setSelectedTemplate(templateId);
      toast({
        title: "Template Applied",
        description: `${template.name} label configuration loaded`
      });
      const industry: SensitivityIndustry = templateId === "healthcare" ? "healthcare" : templateId === "finance" ? "finance" : "general";
      const rows = sectionAccessMappings.map(m => m.qlikAccess);
      mapMutation.mutate({ sectionAccessRows: rows, industry });
    }
  };
  void mapResult;

  const updateLabelSetting = (labelId: string, setting: keyof SensitivityLabel, value: boolean | string) => {
    setLabels(prev => prev.map(label => 
      label.id === labelId ? { ...label, [setting]: value } : label
    ));
  };

  const copyConfiguration = () => {
    const config = JSON.stringify(labels, null, 2);
    navigator.clipboard.writeText(config);
    toast({
      title: "Configuration Copied",
      description: "Label configuration copied to clipboard"
    });
  };

  const exportDocumentation = () => {
    const template = industryTemplates.find(t => t.id === selectedTemplate);
    let doc = `# Sensitivity Labels Configuration\n\n`;
    doc += `## Template: ${template?.name || 'Custom'}\n`;
    doc += `Generated: ${new Date().toISOString()}\n\n`;
    
    doc += `## Label Hierarchy\n\n`;
    labels.forEach(label => {
      doc += `### ${label.name} (Level ${label.level})\n`;
      doc += `- Description: ${label.description}\n`;
      doc += `- Access Control: ${label.accessControl}\n`;
      doc += `- Encryption: ${label.encryption ? 'Enabled' : 'Disabled'}\n`;
      doc += `- Watermark: ${label.watermark ? 'Enabled' : 'Disabled'}\n`;
      doc += `- Prevent Copy: ${label.preventCopy ? 'Yes' : 'No'}\n`;
      doc += `- Prevent Print: ${label.preventPrint ? 'Yes' : 'No'}\n`;
      doc += `- Prevent Export: ${label.preventExport ? 'Yes' : 'No'}\n\n`;
    });

    doc += `## Qlik Section Access Mapping\n\n`;
    sectionAccessMappings.forEach(mapping => {
      doc += `- \`${mapping.qlikAccess}\` → **${mapping.sensitivityLabel}**\n`;
      doc += `  - ${mapping.notes}\n`;
    });

    doc += `\n## Microsoft Purview Integration Steps\n\n`;
    purviewIntegrationSteps.forEach(step => {
      doc += `### Step ${step.step}: ${step.title}\n`;
      doc += `${step.description}\n`;
      step.actions.forEach(action => {
        doc += `- [ ] ${action}\n`;
      });
      doc += `\n`;
    });

    const blob = new Blob([doc], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sensitivity-labels-config-${selectedTemplate}.md`;
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Documentation Exported",
      description: "Sensitivity labels configuration documentation downloaded"
    });
  };

  const getLabelIcon = (level: number) => {
    switch (level) {
      case 1: return <Globe className="h-4 w-4" />;
      case 2: return <Building2 className="h-4 w-4" />;
      case 3: return <ShieldCheck className="h-4 w-4" />;
      case 4: return <ShieldAlert className="h-4 w-4" />;
      default: return <Shield className="h-4 w-4" />;
    }
  };

  const getAccessIcon = (access: string) => {
    switch (access) {
      case "open": return <Unlock className="h-4 w-4 text-green-500" />;
      case "internal": return <Building2 className="h-4 w-4 text-blue-500" />;
      case "restricted": return <Eye className="h-4 w-4 text-yellow-500" />;
      case "confidential": return <Lock className="h-4 w-4 text-red-500" />;
      default: return <Shield className="h-4 w-4" />;
    }
  };

  const categories = Array.from(new Set(sectionAccessMappings.map(m => m.category)));

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Shield className="h-8 w-8 text-orange-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Sensitivity Labels Mapper</h1>
          <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/20">Power BI Governance</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Plan your data classification strategy for Power BI with Microsoft 365 Information Protection integration
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-6">
        <Card className="bg-orange-500/10 border-orange-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Shield className="h-8 w-8 text-orange-500" />
              <div>
                <div className="text-2xl font-bold">{labels.length}</div>
                <div className="text-sm text-muted-foreground">Labels Configured</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Lock className="h-8 w-8 text-orange-500" />
              <div>
                <div className="text-2xl font-bold">{labels.filter(l => l.encryption).length}</div>
                <div className="text-sm text-muted-foreground">Encryption Enabled</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Users className="h-8 w-8 text-orange-500" />
              <div>
                <div className="text-2xl font-bold">{sectionAccessMappings.length}</div>
                <div className="text-sm text-muted-foreground">Access Mappings</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <FileText className="h-8 w-8 text-orange-500" />
              <div>
                <div className="text-2xl font-bold">{industryTemplates.length}</div>
                <div className="text-sm text-muted-foreground">Industry Templates</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex items-center gap-4 mb-6">
        <div className="flex items-center gap-2">
          <Label htmlFor="template-select">Industry Template:</Label>
          <Select value={selectedTemplate} onValueChange={handleTemplateChange}>
            <SelectTrigger className="w-64" data-testid="select-template">
              <SelectValue placeholder="Select a template" />
            </SelectTrigger>
            <SelectContent>
              {industryTemplates.map(template => (
                <SelectItem key={template.id} value={template.id} data-testid={`option-template-${template.id}`}>
                  {template.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex-1" />
        <Button variant="outline" onClick={copyConfiguration} data-testid="button-copy-config">
          <Copy className="h-4 w-4 mr-2" />
          Copy Config
        </Button>
        <Button onClick={exportDocumentation} className="bg-orange-500 hover:bg-orange-600" data-testid="button-export-docs">
          <Download className="h-4 w-4 mr-2" />
          Export Documentation
        </Button>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="hierarchy" data-testid="tab-hierarchy">Label Hierarchy</TabsTrigger>
          <TabsTrigger value="mapping" data-testid="tab-mapping">Section Access Mapping</TabsTrigger>
          <TabsTrigger value="settings" data-testid="tab-settings">Encryption & Access</TabsTrigger>
          <TabsTrigger value="inheritance" data-testid="tab-inheritance">Inheritance Diagram</TabsTrigger>
          <TabsTrigger value="purview" data-testid="tab-purview">Purview Integration</TabsTrigger>
        </TabsList>

        <TabsContent value="hierarchy" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-orange-500" />
                Label Hierarchy Configuration
              </CardTitle>
              <CardDescription>
                Configure your sensitivity label hierarchy from least to most restrictive
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {labels.sort((a, b) => a.level - b.level).map((label, idx) => (
                  <div
                    key={label.id}
                    className="flex items-center gap-4 p-4 border rounded-lg hover-elevate cursor-pointer"
                    onClick={() => setSelectedLabel(label)}
                    data-testid={`label-row-${label.id}`}
                  >
                    <div className={`w-4 h-4 rounded-full ${label.color}`} />
                    <div className="flex items-center gap-2 min-w-32">
                      {getLabelIcon(label.level)}
                      <span className="font-medium">Level {label.level}</span>
                    </div>
                    <div className="flex-1">
                      <div className="font-semibold">{label.name}</div>
                      <div className="text-sm text-muted-foreground">{label.description}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {getAccessIcon(label.accessControl)}
                      <Badge variant="outline" className="capitalize">{label.accessControl}</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      {label.encryption && <Badge className="bg-orange-500/10 text-orange-500">Encrypted</Badge>}
                      {label.watermark && <Badge variant="secondary">Watermark</Badge>}
                      {label.preventExport && <Badge variant="destructive">No Export</Badge>}
                    </div>
                    {idx < labels.length - 1 && (
                      <ArrowDown className="h-4 w-4 text-muted-foreground absolute -bottom-3 left-1/2 -translate-x-1/2" />
                    )}
                  </div>
                ))}
              </div>

              {selectedLabel && (
                <Card className="mt-6 border-orange-500/20">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Settings className="h-5 w-5 text-orange-500" />
                      Configure: {selectedLabel.name}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                      <div className="flex items-center justify-between p-3 border rounded">
                        <Label htmlFor={`encryption-${selectedLabel.id}`}>Encryption</Label>
                        <Switch
                          id={`encryption-${selectedLabel.id}`}
                          checked={selectedLabel.encryption}
                          onCheckedChange={(v) => updateLabelSetting(selectedLabel.id, "encryption", v)}
                          data-testid={`switch-encryption-${selectedLabel.id}`}
                        />
                      </div>
                      <div className="flex items-center justify-between p-3 border rounded">
                        <Label htmlFor={`watermark-${selectedLabel.id}`}>Watermark</Label>
                        <Switch
                          id={`watermark-${selectedLabel.id}`}
                          checked={selectedLabel.watermark}
                          onCheckedChange={(v) => updateLabelSetting(selectedLabel.id, "watermark", v)}
                          data-testid={`switch-watermark-${selectedLabel.id}`}
                        />
                      </div>
                      <div className="flex items-center justify-between p-3 border rounded">
                        <Label htmlFor={`copy-${selectedLabel.id}`}>Prevent Copy</Label>
                        <Switch
                          id={`copy-${selectedLabel.id}`}
                          checked={selectedLabel.preventCopy}
                          onCheckedChange={(v) => updateLabelSetting(selectedLabel.id, "preventCopy", v)}
                          data-testid={`switch-copy-${selectedLabel.id}`}
                        />
                      </div>
                      <div className="flex items-center justify-between p-3 border rounded">
                        <Label htmlFor={`print-${selectedLabel.id}`}>Prevent Print</Label>
                        <Switch
                          id={`print-${selectedLabel.id}`}
                          checked={selectedLabel.preventPrint}
                          onCheckedChange={(v) => updateLabelSetting(selectedLabel.id, "preventPrint", v)}
                          data-testid={`switch-print-${selectedLabel.id}`}
                        />
                      </div>
                      <div className="flex items-center justify-between p-3 border rounded">
                        <Label htmlFor={`export-${selectedLabel.id}`}>Prevent Export</Label>
                        <Switch
                          id={`export-${selectedLabel.id}`}
                          checked={selectedLabel.preventExport}
                          onCheckedChange={(v) => updateLabelSetting(selectedLabel.id, "preventExport", v)}
                          data-testid={`switch-export-${selectedLabel.id}`}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mapping" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Database className="h-5 w-5 text-orange-500" />
                    Qlik Section Access to Sensitivity Labels
                  </CardTitle>
                  <CardDescription>
                    Map your Qlik Section Access patterns to Power BI sensitivity labels
                  </CardDescription>
                </div>
                <div className="flex gap-1 flex-wrap">
                  {categories.map(cat => (
                    <Badge key={cat} variant="outline" className="bg-orange-500/10 text-orange-600 border-orange-500/20" data-testid={`badge-category-${cat.replace(/\s+/g, '-').toLowerCase()}`}>
                      {cat}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-96">
                <div className="space-y-3">
                  {sectionAccessMappings.map((mapping, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-4 p-4 bg-muted rounded-lg border"
                      data-testid={`mapping-row-${idx + 1}`}
                    >
                      <Badge variant="secondary" className="shrink-0">{mapping.category}</Badge>
                      <div className="flex-1">
                        <code className="text-sm font-mono text-orange-600 dark:text-orange-400 bg-orange-500/10 px-2 py-1 rounded">
                          {mapping.qlikAccess}
                        </code>
                      </div>
                      <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="min-w-40">
                        <Badge className={
                          mapping.sensitivityLabel === "Public" ? "bg-green-500" :
                          mapping.sensitivityLabel === "Internal/General" ? "bg-blue-500" :
                          mapping.sensitivityLabel === "Confidential" ? "bg-yellow-500" :
                          "bg-red-500"
                        }>
                          {mapping.sensitivityLabel}
                        </Badge>
                      </div>
                      <div className="flex-1 text-sm text-muted-foreground">
                        {mapping.notes}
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
                <Lightbulb className="h-5 w-5 text-orange-500" />
                Migration Recommendations
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-start gap-3 p-4 bg-orange-500/10 rounded-lg">
                  <CheckCircle2 className="h-5 w-5 text-green-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium">Map ACCESS Levels First</div>
                    <div className="text-sm text-muted-foreground">
                      Start by mapping ADMIN and USER access types to corresponding sensitivity levels
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-4 bg-orange-500/10 rounded-lg">
                  <CheckCircle2 className="h-5 w-5 text-green-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium">Review OMIT Fields</div>
                    <div className="text-sm text-muted-foreground">
                      Fields hidden via OMIT often contain sensitive data requiring higher classification
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-4 bg-orange-500/10 rounded-lg">
                  <AlertTriangle className="h-5 w-5 text-yellow-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium">Group Permissions</div>
                    <div className="text-sm text-muted-foreground">
                      Review all GROUP() patterns - some groups may need custom label configurations
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-4 bg-orange-500/10 rounded-lg">
                  <Info className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium">Test with Pilot Users</div>
                    <div className="text-sm text-muted-foreground">
                      Validate label mappings with representative users before full rollout
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="settings" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {labels.map(label => (
              <Card key={label.id} data-testid={`settings-card-${label.id}`}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <div className={`w-4 h-4 rounded-full ${label.color}`} />
                    {label.name}
                    {getLabelIcon(label.level)}
                  </CardTitle>
                  <CardDescription>{label.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Key className="h-4 w-4 text-orange-500" />
                        <Label>Encryption</Label>
                      </div>
                      <Switch
                        checked={label.encryption}
                        onCheckedChange={(v) => updateLabelSetting(label.id, "encryption", v)}
                        data-testid={`settings-switch-encryption-${label.id}`}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileWarning className="h-4 w-4 text-orange-500" />
                        <Label>Watermark</Label>
                      </div>
                      <Switch
                        checked={label.watermark}
                        onCheckedChange={(v) => updateLabelSetting(label.id, "watermark", v)}
                        data-testid={`settings-switch-watermark-${label.id}`}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Copy className="h-4 w-4 text-orange-500" />
                        <Label>Prevent Copy</Label>
                      </div>
                      <Switch
                        checked={label.preventCopy}
                        onCheckedChange={(v) => updateLabelSetting(label.id, "preventCopy", v)}
                        data-testid={`settings-switch-copy-${label.id}`}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-orange-500" />
                        <Label>Prevent Print</Label>
                      </div>
                      <Switch
                        checked={label.preventPrint}
                        onCheckedChange={(v) => updateLabelSetting(label.id, "preventPrint", v)}
                        data-testid={`settings-switch-print-${label.id}`}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Download className="h-4 w-4 text-orange-500" />
                        <Label>Prevent Export</Label>
                      </div>
                      <Switch
                        checked={label.preventExport}
                        onCheckedChange={(v) => updateLabelSetting(label.id, "preventExport", v)}
                        data-testid={`settings-switch-export-${label.id}`}
                      />
                    </div>
                    <div className="pt-2 border-t">
                      <Label className="text-sm text-muted-foreground mb-2 block">Access Control Level</Label>
                      <Select
                        value={label.accessControl}
                        onValueChange={(v) => updateLabelSetting(label.id, "accessControl", v)}
                      >
                        <SelectTrigger data-testid={`select-access-${label.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="open">Open (Anyone)</SelectItem>
                          <SelectItem value="internal">Internal (Organization)</SelectItem>
                          <SelectItem value="restricted">Restricted (Specific Groups)</SelectItem>
                          <SelectItem value="confidential">Confidential (Named Users)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="inheritance" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowDown className="h-5 w-5 text-orange-500" />
                Label Inheritance Diagram
              </CardTitle>
              <CardDescription>
                Visualize how sensitivity labels flow from data sources through Power BI content
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col items-center gap-2 py-8">
                <div className="text-center p-4 bg-muted rounded-lg border-2 border-orange-500 min-w-64">
                  <Database className="h-8 w-8 mx-auto mb-2 text-orange-500" />
                  <div className="font-semibold">Data Source</div>
                  <div className="text-sm text-muted-foreground">SQL Server, Azure, etc.</div>
                  <Badge className="mt-2 bg-orange-500/10 text-orange-500">Inherits from source classification</Badge>
                </div>
                
                <ArrowDown className="h-8 w-8 text-orange-500" />
                
                <div className="text-center p-4 bg-muted rounded-lg border min-w-64">
                  <div className="font-semibold">Power BI Dataset</div>
                  <div className="text-sm text-muted-foreground">Semantic model with data</div>
                  <div className="flex justify-center gap-2 mt-2">
                    {labels.slice(0, 2).map(l => (
                      <Badge key={l.id} className={`${l.color} text-white`}>{l.name}</Badge>
                    ))}
                  </div>
                </div>
                
                <ArrowDown className="h-8 w-8 text-orange-500" />
                
                <div className="grid grid-cols-3 gap-4 w-full max-w-2xl">
                  <div className="text-center p-4 bg-muted rounded-lg border">
                    <FileText className="h-6 w-6 mx-auto mb-2 text-orange-500" />
                    <div className="font-semibold text-sm">Reports</div>
                    <div className="text-xs text-muted-foreground">Visualizations</div>
                  </div>
                  <div className="text-center p-4 bg-muted rounded-lg border">
                    <Eye className="h-6 w-6 mx-auto mb-2 text-orange-500" />
                    <div className="font-semibold text-sm">Dashboards</div>
                    <div className="text-xs text-muted-foreground">Pinned tiles</div>
                  </div>
                  <div className="text-center p-4 bg-muted rounded-lg border">
                    <Download className="h-6 w-6 mx-auto mb-2 text-orange-500" />
                    <div className="font-semibold text-sm">Exports</div>
                    <div className="text-xs text-muted-foreground">PDF, Excel, etc.</div>
                  </div>
                </div>
                
                <ArrowDown className="h-8 w-8 text-orange-500" />
                
                <div className="text-center p-4 bg-orange-500/10 rounded-lg border border-orange-500/20 min-w-64">
                  <Users className="h-8 w-8 mx-auto mb-2 text-orange-500" />
                  <div className="font-semibold">End Users</div>
                  <div className="text-sm text-muted-foreground">Access based on label permissions</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                    Inheritance Rules
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Child content inherits the most restrictive parent label</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Labels can only be elevated, never downgraded</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Export restrictions flow to all downstream content</span>
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                    Important Considerations
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Mandatory labeling can be enforced via policy</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Admin override may be required for reclassification</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Audit logs track all label changes</span>
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="purview" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-orange-500" />
                Microsoft Purview Integration Guide
              </CardTitle>
              <CardDescription>
                Step-by-step guide to integrate Power BI with Microsoft Purview Information Protection
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-4 p-4 bg-orange-500/10 rounded-lg mb-6">
                <Info className="h-6 w-6 text-orange-500 shrink-0" />
                <div>
                  <div className="font-medium">Prerequisites</div>
                  <div className="text-sm text-muted-foreground">
                    Microsoft 365 E3/E5 or Microsoft Information Protection P1/P2 license required.
                    Power BI Pro or Premium capacity needed for sensitivity labels.
                  </div>
                </div>
              </div>

              <Accordion type="single" collapsible className="w-full">
                {purviewIntegrationSteps.map((step) => (
                  <AccordionItem key={step.step} value={`step-${step.step}`}>
                    <AccordionTrigger className="hover:no-underline" data-testid={`accordion-step-${step.step}`}>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center justify-center w-8 h-8 rounded-full bg-orange-500 text-white font-bold">
                          {step.step}
                        </div>
                        <div className="text-left">
                          <div className="font-semibold">{step.title}</div>
                          <div className="text-sm text-muted-foreground font-normal">{step.description}</div>
                        </div>
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="pl-11 space-y-2">
                        {step.actions.map((action, idx) => (
                          <div key={idx} className="flex items-center gap-2 p-2 bg-muted rounded">
                            <input type="checkbox" className="h-4 w-4" data-testid={`checkbox-step-${step.step}-action-${idx + 1}`} />
                            <span className="text-sm">{action}</span>
                          </div>
                        ))}
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>

              <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <ExternalLink className="h-4 w-4 text-orange-500" />
                      Helpful Resources
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <Button variant="ghost" className="p-0 h-auto text-orange-600 underline" data-testid="link-purview-docs">
                      Microsoft Purview Documentation
                    </Button>
                    <br />
                    <Button variant="ghost" className="p-0 h-auto text-orange-600 underline" data-testid="link-pbi-sensitivity">
                      Power BI Sensitivity Labels Guide
                    </Button>
                    <br />
                    <Button variant="ghost" className="p-0 h-auto text-orange-600 underline" data-testid="link-compliance-center">
                      Microsoft Compliance Center
                    </Button>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500" />
                      Common Issues
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <div className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5 shrink-0" />
                      <span>Labels not appearing: Check license and policy publication</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5 shrink-0" />
                      <span>Inheritance not working: Verify tenant settings in Admin Portal</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <ArrowRight className="h-4 w-4 text-orange-500 mt-0.5 shrink-0" />
                      <span>Export blocked: Check sensitivity label restrictions</span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
