import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  Sparkles,
  MessageSquare,
  Database,
  Shield,
  Users,
  Bot,
  FileText,
  BarChart3,
  BookOpen,
  CheckCircle,
  AlertTriangle,
  Info,
  Lightbulb,
  Lock,
  Eye,
  ClipboardList,
  FileCheck,
  Target,
  MessageCircle,
  ThumbsUp,
  Copy,
  Play,
  Tag,
  Link2,
  FileQuestion,
  Layers,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

const copilotCapabilities = [
  {
    name: "Natural Language to DAX",
    description: "Ask questions in plain English and get DAX formulas",
    status: "available",
    example: "\"What was total sales last quarter compared to previous year?\"",
  },
  {
    name: "Visual Generation",
    description: "Create charts and visuals through conversation",
    status: "available",
    example: "\"Create a bar chart showing sales by region\"",
  },
  {
    name: "Report Summaries",
    description: "Generate executive summaries of report pages",
    status: "available",
    example: "\"Summarize the key insights from this dashboard\"",
  },
  {
    name: "Q&A Enhancement",
    description: "Improved natural language understanding for Q&A",
    status: "available",
    example: "\"Which products are underperforming this month?\"",
  },
  {
    name: "Narrative Generation",
    description: "Auto-generate text insights about your data",
    status: "preview",
    example: "\"Write a narrative about sales trends\"",
  },
  {
    name: "Measure Suggestions",
    description: "AI-powered DAX measure recommendations",
    status: "available",
    example: "\"Suggest measures for analyzing customer retention\"",
  },
];

const licensingRequirements = [
  { feature: "Copilot in Power BI Desktop", requirement: "Power BI Pro or Premium Per User (PPU)", notes: "Requires Fabric capacity" },
  { feature: "Copilot in Power BI Service", requirement: "Premium or Fabric Capacity (F64+)", notes: "Tenant-level enablement required" },
  { feature: "Copilot in Report Editing", requirement: "Edit permissions + Copilot license", notes: "Creator/Editor role needed" },
  { feature: "Copilot Q&A for Viewers", requirement: "Viewer license + Copilot enabled workspace", notes: "Read-only Copilot interactions" },
];

const dataPreparationBestPractices = [
  {
    category: "Naming Conventions",
    icon: Tag,
    practices: [
      "Use clear, business-friendly column names (e.g., 'Total Sales' not 'tot_sls')",
      "Avoid abbreviations and technical jargon in field names",
      "Use consistent naming patterns across related tables",
      "Include units in measure names when relevant (e.g., 'Revenue USD')",
    ],
  },
  {
    category: "Descriptions & Documentation",
    icon: FileText,
    practices: [
      "Add descriptions to all tables explaining their purpose",
      "Document each column with business context and usage",
      "Include sample values in descriptions for clarity",
      "Describe calculated measures with their formula intent",
    ],
  },
  {
    category: "Relationship Optimization",
    icon: Link2,
    practices: [
      "Ensure all relationships are correctly defined",
      "Use single-direction filtering where possible",
      "Avoid ambiguous relationships between tables",
      "Document relationship cardinality in model documentation",
    ],
  },
  {
    category: "Semantic Model Tips",
    icon: Layers,
    practices: [
      "Organize measures into display folders",
      "Hide technical columns not needed for analysis",
      "Create hierarchies for drill-down scenarios",
      "Use synonyms to improve natural language recognition",
    ],
  },
];

const securityControls = [
  {
    control: "Data Access Controls",
    description: "Row-level security (RLS) applies to Copilot interactions",
    status: "enforced",
    recommendation: "Ensure RLS rules are comprehensive before enabling Copilot",
  },
  {
    control: "Sensitivity Labels",
    description: "Microsoft Purview sensitivity labels are respected",
    status: "enforced",
    recommendation: "Apply appropriate labels to datasets with sensitive data",
  },
  {
    control: "Audit Logging",
    description: "Copilot interactions are logged in the unified audit log",
    status: "available",
    recommendation: "Enable audit log retention and review Copilot usage patterns",
  },
  {
    control: "Tenant Settings",
    description: "Admin controls for enabling/disabling Copilot features",
    status: "configurable",
    recommendation: "Start with a pilot group before tenant-wide rollout",
  },
];

const complianceConsiderations = [
  { area: "Data Residency", consideration: "Copilot processes data in the same region as your Fabric capacity", action: "Verify capacity region meets compliance requirements" },
  { area: "Data Retention", consideration: "Prompts and responses are not stored long-term by default", action: "Review Microsoft's AI data handling policies" },
  { area: "PII Handling", consideration: "Copilot may surface PII if present in underlying data", action: "Implement data masking for sensitive fields" },
  { area: "Model Training", consideration: "Your data is not used to train foundation models", action: "Review and communicate data usage policies to stakeholders" },
];

const samplePrompts = [
  {
    useCase: "Sales Analysis",
    prompts: [
      "What were our top 5 products by revenue last quarter?",
      "Show me the sales trend for the past 12 months",
      "Compare regional performance year over year",
      "Which customers have declining purchase frequency?",
    ],
  },
  {
    useCase: "Financial Reporting",
    prompts: [
      "Summarize the key financial metrics for Q4",
      "Create a variance analysis chart for budget vs actual",
      "What is the gross margin trend by product category?",
      "Show expense breakdown by department",
    ],
  },
  {
    useCase: "Operations",
    prompts: [
      "Which suppliers have the longest lead times?",
      "Show inventory turnover by warehouse location",
      "What's the trend in on-time delivery rates?",
      "Create a chart showing production efficiency metrics",
    ],
  },
  {
    useCase: "HR Analytics",
    prompts: [
      "What is the attrition rate by department?",
      "Show headcount growth over the past 2 years",
      "Compare average tenure across job levels",
      "Which teams have the highest engagement scores?",
    ],
  },
];

const limitations = [
  {
    limitation: "Context Window",
    description: "Copilot has limited context about your full data model",
    workaround: "Break complex questions into simpler, focused queries",
  },
  {
    limitation: "Complex Calculations",
    description: "May struggle with intricate time intelligence or advanced DAX",
    workaround: "Pre-build complex measures and reference them in questions",
  },
  {
    limitation: "Visual Customization",
    description: "Generated visuals may need manual formatting adjustments",
    workaround: "Use Copilot for structure, then manually customize appearance",
  },
  {
    limitation: "Cross-Report Context",
    description: "Cannot reference data from other reports or datasets",
    workaround: "Consolidate related data into a single semantic model",
  },
];

export default function CopilotIntegrationGuide() {
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);

  const handleCopyPrompt = (prompt: string) => {
    navigator.clipboard.writeText(prompt);
    setCopiedPrompt(prompt);
    setTimeout(() => setCopiedPrompt(null), 2000);
  };

  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-orange-500/10 rounded-lg">
            <Sparkles className="h-8 w-8 text-orange-500" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Copilot Integration Guide</h1>
            <p className="text-muted-foreground">Integrate Microsoft Copilot with Power BI and Fabric</p>
          </div>
        </div>

        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Sparkles className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to explore Microsoft Copilot integration features, best practices, and adoption strategies.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-orange-500/10 rounded-lg">
            <Sparkles className="h-8 w-8 text-orange-500" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Copilot Integration Guide</h1>
            <p className="text-muted-foreground">Integrate Microsoft Copilot with Power BI and Fabric</p>
          </div>
        </div>
        <Badge className="bg-orange-500/10 text-orange-500 border-0">
          <Bot className="w-3 h-3 mr-1" />
          Fabric AI Feature
        </Badge>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Capabilities</p>
                <p className="text-3xl font-bold" data-testid="text-capabilities">{copilotCapabilities.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-orange-500/10 flex items-center justify-center">
                <Sparkles className="h-6 w-6 text-orange-500" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Best Practices</p>
                <p className="text-3xl font-bold" data-testid="text-best-practices">{dataPreparationBestPractices.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Database className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Security Controls</p>
                <p className="text-3xl font-bold" data-testid="text-security">{securityControls.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <Shield className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Sample Prompts</p>
                <p className="text-3xl font-bold" data-testid="text-prompts">{samplePrompts.reduce((acc, cat) => acc + cat.prompts.length, 0)}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-purple-500/10 flex items-center justify-center">
                <MessageSquare className="h-6 w-6 text-purple-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">
            <Sparkles className="w-4 h-4 mr-2" />
            Copilot Overview
          </TabsTrigger>
          <TabsTrigger value="data-prep" data-testid="tab-data-prep">
            <Database className="w-4 h-4 mr-2" />
            Data Preparation
          </TabsTrigger>
          <TabsTrigger value="security" data-testid="tab-security">
            <Shield className="w-4 h-4 mr-2" />
            Security & Governance
          </TabsTrigger>
          <TabsTrigger value="adoption" data-testid="tab-adoption">
            <Users className="w-4 h-4 mr-2" />
            Adoption
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bot className="h-5 w-5 text-orange-500" />
                  Copilot for Power BI Capabilities
                </CardTitle>
                <CardDescription>AI-powered features available in Power BI with Copilot</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px] pr-4">
                  <div className="space-y-4">
                    {copilotCapabilities.map((capability, i) => (
                      <div key={i} className="p-4 border rounded-lg" data-testid={`capability-${i}`}>
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <h4 className="font-medium">{capability.name}</h4>
                          <Badge className={capability.status === "available" ? "bg-green-500/10 text-green-600" : "bg-amber-500/10 text-amber-600"}>
                            {capability.status === "available" ? "Available" : "Preview"}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">{capability.description}</p>
                        <div className="bg-muted/50 rounded p-2">
                          <p className="text-xs font-mono text-muted-foreground">{capability.example}</p>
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
                  <FileCheck className="h-5 w-5 text-orange-500" />
                  Licensing Requirements
                </CardTitle>
                <CardDescription>License and capacity requirements for Copilot features</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Feature</TableHead>
                      <TableHead>Requirement</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {licensingRequirements.map((req, i) => (
                      <TableRow key={i} data-testid={`license-row-${i}`}>
                        <TableCell className="font-medium">{req.feature}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{req.requirement}</Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{req.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                <div className="mt-6 p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <div className="flex items-start gap-3">
                    <Info className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-medium text-sm">Fabric Capacity Requirement</h4>
                      <p className="text-sm text-muted-foreground mt-1">
                        Copilot in Power BI requires a Fabric F64 or higher capacity, or a Power BI Premium P1 or higher capacity. 
                        The capacity must be in a supported region with Copilot enabled at the tenant level.
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-orange-500" />
                How Copilot Works in Power BI
              </CardTitle>
              <CardDescription>Understanding the AI-powered workflow</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="p-4 bg-orange-500/10 rounded-lg text-center border border-orange-500/20">
                  <MessageSquare className="h-8 w-8 text-orange-500 mx-auto mb-2" />
                  <h4 className="font-medium text-sm">1. Natural Language Input</h4>
                  <p className="text-xs text-muted-foreground mt-1">User asks a question in plain English</p>
                </div>
                <div className="p-4 bg-blue-500/10 rounded-lg text-center border border-blue-500/20">
                  <Bot className="h-8 w-8 text-blue-600 mx-auto mb-2" />
                  <h4 className="font-medium text-sm">2. AI Processing</h4>
                  <p className="text-xs text-muted-foreground mt-1">Copilot interprets intent and schema</p>
                </div>
                <div className="p-4 bg-purple-500/10 rounded-lg text-center border border-purple-500/20">
                  <FileText className="h-8 w-8 text-purple-600 mx-auto mb-2" />
                  <h4 className="font-medium text-sm">3. DAX/Visual Generation</h4>
                  <p className="text-xs text-muted-foreground mt-1">Generates appropriate DAX or visuals</p>
                </div>
                <div className="p-4 bg-green-500/10 rounded-lg text-center border border-green-500/20">
                  <CheckCircle className="h-8 w-8 text-green-600 mx-auto mb-2" />
                  <h4 className="font-medium text-sm">4. Results Display</h4>
                  <p className="text-xs text-muted-foreground mt-1">User sees answers and insights</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="data-prep" className="mt-4 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb className="h-5 w-5 text-orange-500" />
                Best Practices for Copilot-Ready Data
              </CardTitle>
              <CardDescription>Optimize your semantic model for better Copilot interactions</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {dataPreparationBestPractices.map((category, i) => (
                  <div key={i} className="border rounded-lg p-4" data-testid={`best-practice-${i}`}>
                    <div className="flex items-center gap-2 mb-4">
                      <div className="p-2 bg-orange-500/10 rounded-lg">
                        <category.icon className="h-5 w-5 text-orange-500" />
                      </div>
                      <h3 className="font-semibold">{category.category}</h3>
                    </div>
                    <ul className="space-y-2">
                      {category.practices.map((practice, j) => (
                        <li key={j} className="flex items-start gap-2 text-sm">
                          <CheckCircle className="h-4 w-4 text-green-600 shrink-0 mt-0.5" />
                          <span className="text-muted-foreground">{practice}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-orange-500" />
                Synonym Configuration
              </CardTitle>
              <CardDescription>Configure synonyms to improve natural language understanding</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Column Name</TableHead>
                    <TableHead>Recommended Synonyms</TableHead>
                    <TableHead>Example Questions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow data-testid="synonym-row-0">
                    <TableCell className="font-medium">Total Sales</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">revenue</Badge>
                        <Badge variant="outline">income</Badge>
                        <Badge variant="outline">earnings</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">"What's our revenue this quarter?"</TableCell>
                  </TableRow>
                  <TableRow data-testid="synonym-row-1">
                    <TableCell className="font-medium">Customer Name</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">client</Badge>
                        <Badge variant="outline">account</Badge>
                        <Badge variant="outline">buyer</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">"Which clients had the most orders?"</TableCell>
                  </TableRow>
                  <TableRow data-testid="synonym-row-2">
                    <TableCell className="font-medium">Order Date</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">purchase date</Badge>
                        <Badge variant="outline">transaction date</Badge>
                        <Badge variant="outline">sale date</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">"Show transactions from last month"</TableCell>
                  </TableRow>
                  <TableRow data-testid="synonym-row-3">
                    <TableCell className="font-medium">Quantity</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">units</Badge>
                        <Badge variant="outline">count</Badge>
                        <Badge variant="outline">volume</Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">"What was the total unit count?"</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="mt-4 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-orange-500" />
                Copilot Security Controls
              </CardTitle>
              <CardDescription>Understanding how security is enforced with Copilot</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {securityControls.map((control, i) => (
                  <div key={i} className="border rounded-lg p-4" data-testid={`security-control-${i}`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <h4 className="font-medium">{control.control}</h4>
                          <Badge className={
                            control.status === "enforced" ? "bg-green-500/10 text-green-600" :
                            control.status === "available" ? "bg-blue-500/10 text-blue-600" :
                            "bg-amber-500/10 text-amber-600"
                          }>
                            {control.status.charAt(0).toUpperCase() + control.status.slice(1)}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">{control.description}</p>
                        <div className="flex items-start gap-2 bg-muted/50 rounded p-2">
                          <Lightbulb className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
                          <p className="text-xs text-muted-foreground">{control.recommendation}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="h-5 w-5 text-orange-500" />
                Audit Logging for Copilot
              </CardTitle>
              <CardDescription>Track and monitor Copilot usage across your organization</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Event Type</TableHead>
                    <TableHead>What's Logged</TableHead>
                    <TableHead>Retention</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow data-testid="audit-row-0">
                    <TableCell className="font-medium">CopilotQuery</TableCell>
                    <TableCell className="text-sm text-muted-foreground">User prompts and query metadata</TableCell>
                    <TableCell><Badge variant="outline">90 days</Badge></TableCell>
                  </TableRow>
                  <TableRow data-testid="audit-row-1">
                    <TableCell className="font-medium">CopilotResponse</TableCell>
                    <TableCell className="text-sm text-muted-foreground">AI response type and completion status</TableCell>
                    <TableCell><Badge variant="outline">90 days</Badge></TableCell>
                  </TableRow>
                  <TableRow data-testid="audit-row-2">
                    <TableCell className="font-medium">CopilotMeasureCreated</TableCell>
                    <TableCell className="text-sm text-muted-foreground">Measures generated by Copilot</TableCell>
                    <TableCell><Badge variant="outline">90 days</Badge></TableCell>
                  </TableRow>
                  <TableRow data-testid="audit-row-3">
                    <TableCell className="font-medium">CopilotVisualCreated</TableCell>
                    <TableCell className="text-sm text-muted-foreground">Visuals generated by Copilot</TableCell>
                    <TableCell><Badge variant="outline">90 days</Badge></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-orange-500" />
                Compliance Considerations
              </CardTitle>
              <CardDescription>Important compliance factors when using Copilot</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {complianceConsiderations.map((item, i) => (
                  <div key={i} className="border rounded-lg p-4" data-testid={`compliance-${i}`}>
                    <div className="flex items-center gap-2 mb-2">
                      {item.area === "Data Residency" && <Database className="h-4 w-4 text-orange-500" />}
                      {item.area === "Data Retention" && <FileText className="h-4 w-4 text-orange-500" />}
                      {item.area === "PII Handling" && <Lock className="h-4 w-4 text-orange-500" />}
                      {item.area === "Model Training" && <Bot className="h-4 w-4 text-orange-500" />}
                      <h4 className="font-medium text-sm">{item.area}</h4>
                    </div>
                    <p className="text-sm text-muted-foreground mb-2">{item.consideration}</p>
                    <div className="flex items-start gap-2 bg-green-500/10 rounded p-2 border border-green-500/20">
                      <CheckCircle className="h-4 w-4 text-green-600 shrink-0 mt-0.5" />
                      <p className="text-xs">{item.action}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="adoption" className="mt-4 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5 text-orange-500" />
                Training Users on Copilot
              </CardTitle>
              <CardDescription>Recommended training approach for your organization</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="border rounded-lg p-4 text-center" data-testid="training-phase-0">
                  <div className="w-12 h-12 rounded-full bg-orange-500/10 flex items-center justify-center mx-auto mb-3">
                    <span className="text-xl font-bold text-orange-500">1</span>
                  </div>
                  <h4 className="font-medium mb-2">Awareness Phase</h4>
                  <p className="text-sm text-muted-foreground">
                    Introduce Copilot capabilities and demonstrate basic use cases in a webinar format
                  </p>
                </div>
                <div className="border rounded-lg p-4 text-center" data-testid="training-phase-1">
                  <div className="w-12 h-12 rounded-full bg-blue-500/10 flex items-center justify-center mx-auto mb-3">
                    <span className="text-xl font-bold text-blue-600">2</span>
                  </div>
                  <h4 className="font-medium mb-2">Hands-on Training</h4>
                  <p className="text-sm text-muted-foreground">
                    Interactive workshops with real datasets and guided exercises
                  </p>
                </div>
                <div className="border rounded-lg p-4 text-center" data-testid="training-phase-2">
                  <div className="w-12 h-12 rounded-full bg-green-500/10 flex items-center justify-center mx-auto mb-3">
                    <span className="text-xl font-bold text-green-600">3</span>
                  </div>
                  <h4 className="font-medium mb-2">Champions Program</h4>
                  <p className="text-sm text-muted-foreground">
                    Develop power users who can support their teams and share best practices
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageCircle className="h-5 w-5 text-orange-500" />
                Sample Prompts by Use Case
              </CardTitle>
              <CardDescription>Ready-to-use prompts for common business scenarios</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {samplePrompts.map((category, i) => (
                  <div key={i} className="border rounded-lg p-4" data-testid={`prompt-category-${i}`}>
                    <h4 className="font-semibold mb-3 flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-orange-500" />
                      {category.useCase}
                    </h4>
                    <div className="space-y-2">
                      {category.prompts.map((prompt, j) => (
                        <div key={j} className="flex items-center justify-between gap-2 p-2 bg-muted/50 rounded group">
                          <p className="text-sm font-mono">{prompt}</p>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                            onClick={() => handleCopyPrompt(prompt)}
                            data-testid={`copy-prompt-${i}-${j}`}
                          >
                            {copiedPrompt === prompt ? (
                              <CheckCircle className="h-4 w-4 text-green-600" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                          </Button>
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
                <AlertTriangle className="h-5 w-5 text-orange-500" />
                Limitations & Workarounds
              </CardTitle>
              <CardDescription>Known limitations and how to address them</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Limitation</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Workaround</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {limitations.map((item, i) => (
                    <TableRow key={i} data-testid={`limitation-row-${i}`}>
                      <TableCell className="font-medium">{item.limitation}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{item.description}</TableCell>
                      <TableCell>
                        <div className="flex items-start gap-2">
                          <Lightbulb className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
                          <span className="text-sm">{item.workaround}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ThumbsUp className="h-5 w-5 text-orange-500" />
                Feedback Collection
              </CardTitle>
              <CardDescription>Gather user feedback to improve Copilot adoption</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border rounded-lg p-4" data-testid="feedback-method-0">
                  <h4 className="font-medium mb-2">In-App Feedback</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Use the thumbs up/down buttons after each Copilot response to rate accuracy
                  </p>
                  <Button variant="outline" size="sm" data-testid="button-view-feedback">
                    <FileQuestion className="h-4 w-4 mr-2" />
                    View Feedback Reports
                  </Button>
                </div>
                <div className="border rounded-lg p-4" data-testid="feedback-method-1">
                  <h4 className="font-medium mb-2">Usage Surveys</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Periodic surveys to understand user satisfaction and feature requests
                  </p>
                  <Button variant="outline" size="sm" data-testid="button-send-survey">
                    <Play className="h-4 w-4 mr-2" />
                    Send Survey
                  </Button>
                </div>
              </div>

              <div className="mt-6 p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                <div className="flex items-start gap-3">
                  <Info className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-medium text-sm">Continuous Improvement</h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Regularly review Copilot usage patterns and feedback to identify training opportunities, 
                      optimize data models for better responses, and share successful prompt patterns across your organization.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
