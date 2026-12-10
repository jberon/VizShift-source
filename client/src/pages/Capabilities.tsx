import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import {
  Zap,
  Shield,
  Database,
  Network,
  Code2,
  Upload,
  FileText,
  CheckCircle,
  ArrowRight,
  Search,
  BarChart3,
  Target,
  Rocket,
  Bot,
  Layers,
  Clock,
  Users,
  FileCode,
  LayoutGrid,
  Gauge,
  FlaskConical,
  TrendingUp,
  AlertTriangle,
  DollarSign,
  Calculator,
  Workflow,
  Cloud,
  Lock,
  BookOpen,
  GitBranch,
  Warehouse,
  Presentation,
  ClipboardCheck,
  Radar,
  Navigation,
  Flag,
  FolderOutput,
  Activity,
  Handshake,
  Smartphone,
  Award,
  MessageSquare,
  SplitSquareVertical,
  FileStack,
  Table,
  History,
  Link2,
  Sparkles,
  ListTodo,
  Calendar,
  TestTube,
  FileBarChart,
  UserCheck,
  LineChart,
  ShieldCheck,
  Eye,
  MessagesSquare,
  Undo2,
  Timer,
  GraduationCap,
  Lightbulb,
  Key,
  RefreshCcw,
  FileSearch,
} from "lucide-react";

type FeatureCategory = "discovery" | "conversion" | "validation" | "governance" | "deployment" | "ai";

interface Feature {
  icon: React.ElementType;
  title: string;
  description: string;
  link: string;
  badge?: string;
  category: FeatureCategory;
}

const features: Feature[] = [
  // Discovery & Assessment
  { icon: Search, title: "Metadata Harvester", description: "Auto-scan Qlik environments to extract metadata, expressions, data sources, and data models.", link: "/metadata-harvester", category: "discovery" },
  { icon: Radar, title: "Multi-Environment Harvester", description: "Scan QlikView, Qlik Sense, and Qlik Cloud environments with real-time progress.", link: "/harvester-dashboard", category: "discovery" },
  { icon: Database, title: "Data Source Inventory", description: "Track all database connections, API endpoints, and file sources with credential status.", link: "/data-sources", category: "discovery" },
  { icon: GitBranch, title: "Data Lineage & Source Mapping", description: "Visualize complete data flows from source systems through QVD files to dashboards.", link: "/data-lineage", category: "discovery" },
  { icon: Radar, title: "Source System Discovery", description: "Auto-discover and categorize all data sources with Power BI readiness scoring.", link: "/source-systems", category: "discovery" },
  { icon: Target, title: "Impact Analysis Matrix", description: "Dashboard-to-source dependency matrix with complexity scoring.", link: "/impact-matrix", category: "discovery" },
  { icon: Network, title: "Dependency Mapping", description: "Visualize relationships between dashboards and data sources with impact analysis.", link: "/dependencies", category: "discovery" },
  { icon: Activity, title: "Usage Analytics", description: "Track report usage, access frequency, and user engagement metrics.", link: "/usage-analytics", category: "discovery" },
  { icon: Calculator, title: "Migration Calculator", description: "Estimate migration effort with ROI projections and timeline estimates.", link: "/calculator", category: "discovery" },
  { icon: Target, title: "App Rationalization", description: "Usage analytics engine with migrate/consolidate/retire recommendations.", link: "/rationalization", category: "discovery" },
  { icon: Layers, title: "Tier Management", description: "Visual drag-and-drop interface for organizing applications into migration tiers.", link: "/tiers", category: "discovery" },
  { icon: AlertTriangle, title: "Risk Scoring Dashboard", description: "Auto-calculated risk scores based on complexity, dependencies, and security.", link: "/risk-scoring", category: "discovery" },

  // Conversion
  { icon: Sparkles, title: "Automatic DAX Translation", description: "Intelligent translation engine converts 50+ Qlik functions to DAX with confidence scoring.", link: "/expressions", badge: "Core", category: "conversion" },
  { icon: Zap, title: "Automated Conversion Engine", description: "Bulk DAX conversion with High/Medium/Low confidence scoring.", link: "/conversion-engine", category: "conversion" },
  { icon: Code2, title: "Expression Translation Library", description: "Build a reusable library of Qlik-to-DAX translations across projects.", link: "/expressions", category: "conversion" },
  { icon: Lock, title: "Section Access to RLS Converter", description: "Convert Qlik Section Access security to Power BI Row-Level Security.", link: "/security-converter", category: "conversion" },
  { icon: FileCode, title: "Load Script Analyzer", description: "Parse QVS load scripts and generate Power Query M code equivalents.", link: "/script-analyzer", category: "conversion" },
  { icon: LayoutGrid, title: "Visual/Chart Mapper", description: "Map 22+ Qlik chart types to Power BI visuals with theme export.", link: "/visual-mapper", category: "conversion" },
  { icon: GitBranch, title: "ETL/dbt Conversion", description: "Transform Qlik load scripts into dbt projects with SQL output.", link: "/dbt-conversion", category: "conversion" },
  { icon: Code2, title: "ETL Script Converter", description: "Convert Qlik load scripts to standard SQL and dbt models.", link: "/etl-converter", category: "conversion" },
  { icon: Warehouse, title: "QVD to Parquet/Delta Lake", description: "Convert QVD files directly to Parquet or Delta Lake format.", link: "/qvd-parquet", category: "conversion" },
  { icon: LayoutGrid, title: "Extension Visual Mapper", description: "Custom visual compatibility matrix with Inforiver, ZoomCharts alternatives.", link: "/extension-mapper", category: "conversion" },
  { icon: Gauge, title: "DAX Optimizer", description: "Performance analysis with storage and formula engine optimization suggestions.", link: "/dax-optimizer", category: "conversion" },

  // Validation & Testing
  { icon: CheckCircle, title: "Data Validation Engine", description: "Pre/post-migration validation with row count comparisons and KPI verification.", link: "/validation", badge: "Core", category: "validation" },
  { icon: FlaskConical, title: "Automated Regression Testing", description: "Define KPI comparison tests and schedule automated validations.", link: "/regression-testing", category: "validation" },
  { icon: SplitSquareVertical, title: "Visual Comparison", description: "Side-by-side visual comparison of Qlik dashboards and Power BI reports.", link: "/comparison", category: "validation" },
  { icon: ClipboardCheck, title: "UAT Collaboration Workflow", description: "Structured user acceptance testing with issue tracking and sign-off.", link: "/uat-workflow", category: "validation" },
  { icon: Rocket, title: "Production Readiness", description: "Pre-go-live validation checklist covering all migration aspects.", link: "/production-readiness", category: "validation" },
  { icon: Gauge, title: "Conversion Metrics", description: "Track automation rates (70%+ automated) and conversion progress.", link: "/conversion-metrics", category: "validation" },

  // Governance & Compliance
  { icon: History, title: "Enterprise Audit Logs", description: "Complete audit trail with 7-year retention for regulatory compliance.", link: "/audit", badge: "Core", category: "governance" },
  { icon: Award, title: "Compliance Certifications", description: "Security, SOC2, and internal audit certification packages.", link: "/compliance", category: "governance" },
  { icon: Shield, title: "Security Dashboard", description: "Encryption settings, data retention policies, and compliance management.", link: "/security-dashboard", category: "governance" },
  { icon: FileText, title: "Auto-Generated Documentation", description: "Comprehensive README documentation for every converted dashboard.", link: "/queue", category: "governance" },
  { icon: FileStack, title: "Runbook Generator", description: "Auto-generate comprehensive migration runbooks for each application.", link: "/runbooks", category: "governance" },
  { icon: Layers, title: "Summary Runbook", description: "Aggregate cross-environment statistics for all applications.", link: "/summary-runbook", category: "governance" },
  { icon: DollarSign, title: "ROI & Cost Tracking", description: "Track hours saved, license cost comparisons, and projected savings.", link: "/roi-tracking", category: "governance" },
  { icon: TrendingUp, title: "Executive Dashboard", description: "Real-time migration progress for leadership with risk heatmaps.", link: "/executive", category: "governance" },

  // Deployment & Adoption
  { icon: Upload, title: "Batch Upload & Processing", description: "Upload up to 100 files at once with parallel processing.", link: "/upload", badge: "Core", category: "deployment" },
  { icon: ListTodo, title: "Priority Queue Management", description: "Organize conversions by priority level with department assignments.", link: "/queue", category: "deployment" },
  { icon: Link2, title: "Live Qlik & Power BI Integrations", description: "Connect directly to Qlik Cloud and Power BI workspaces.", link: "/integrations", category: "deployment" },
  { icon: Cloud, title: "Microsoft Fabric Integration", description: "Deploy to Microsoft Fabric workspaces and OneLake storage.", link: "/fabric-integration", category: "deployment" },
  { icon: Cloud, title: "Fabric Destination", description: "Configure migration to Lakehouse, Warehouse, and Semantic Models.", link: "/fabric-destination", category: "deployment" },
  { icon: FolderOutput, title: "PBIP Export", description: "Export Power BI reports in PBIP format for version control.", link: "/pbip-export", category: "deployment" },
  { icon: Calendar, title: "Migration Roadmap", description: "Plan migration waves with target dates and stakeholder tracking.", link: "/roadmap", category: "deployment" },
  { icon: Flag, title: "Last-Mile Development", description: "Track and manage the final 30% of manual work after automation.", link: "/last-mile", category: "deployment" },
  { icon: Users, title: "User Adoption Analytics", description: "Track dashboard usage patterns and Power BI adoption rates.", link: "/adoption-analytics", category: "deployment" },
  { icon: MessageSquare, title: "Communication Hub", description: "Stakeholder communications, go-live checklists, and training schedules.", link: "/communication-hub", category: "deployment" },
  { icon: BookOpen, title: "Training Modules", description: "Interactive Power BI training courses with certifications.", link: "/training", category: "deployment" },
  { icon: Presentation, title: "Executive Readout Generator", description: "Auto-generate stakeholder presentations with ROI metrics.", link: "/executive-readout", category: "deployment" },

  // AI Intelligence
  { icon: Bot, title: "AI Migration Assistant", description: "Intelligent chatbot for migration Q&A and best practices guidance.", link: "/ai-assistant", badge: "AI", category: "ai" },
  { icon: Bot, title: "AI Migration Advisor", description: "GPT-powered expression analysis with interactive chat.", link: "/ai-advisor", badge: "AI", category: "ai" },
  { icon: TrendingUp, title: "Smart Complexity Predictor", description: "ML-based effort estimation using historical migration patterns.", link: "/complexity-predictor", badge: "AI", category: "ai" },
  { icon: AlertTriangle, title: "AI Risk Analyzer", description: "Predictive failure detection with mitigation recommendations.", link: "/risk-analyzer", badge: "AI", category: "ai" },
  { icon: Cloud, title: "Qlik Cloud API Direct Import", description: "Authenticated connection for direct app and metadata import.", link: "/qlik-cloud", category: "ai" },
  { icon: Gauge, title: "Performance Optimization Advisor", description: "Analyze data models and get prioritized DAX improvements.", link: "/performance-advisor", category: "ai" },
];

const categoryInfo: Record<FeatureCategory, { label: string; icon: React.ElementType; description: string }> = {
  discovery: { label: "Discovery & Assessment", icon: Search, description: "Scan, catalog, and assess your Qlik environment" },
  conversion: { label: "Conversion", icon: Zap, description: "Automated DAX translation and asset conversion" },
  validation: { label: "Validation & Testing", icon: CheckCircle, description: "Data accuracy and regression testing" },
  governance: { label: "Governance & Compliance", icon: Shield, description: "Audit trails, security, and documentation" },
  deployment: { label: "Deployment & Adoption", icon: Rocket, description: "Deploy to Power BI and drive user adoption" },
  ai: { label: "AI Intelligence", icon: Bot, description: "AI-powered analysis and recommendations" },
};

export default function Capabilities() {
  const [activeTab, setActiveTab] = useState<FeatureCategory>("discovery");

  const filteredFeatures = features.filter(f => f.category === activeTab);

  return (
    <div className="space-y-8">
      <PageHeader
        icon={LayoutGrid}
        title="Platform Capabilities"
        description="130+ purpose-built tools for Qlik to Power BI migration"
        helpText="Explore the full suite of migration tools organized by stage of the migration lifecycle."
        actions={
          <Link href="/command-center">
            <Button data-testid="button-start-guided">
              Start Guided Migration
              <ArrowRight className="h-4 w-4 ml-2" />
            </Button>
          </Link>
        }
      />

      {/* Stats row */}
      <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
        <Card className="text-center p-4">
          <CardContent className="p-0">
            <p className="text-3xl font-bold text-primary">130+</p>
            <p className="text-sm text-muted-foreground">Total Tools</p>
          </CardContent>
        </Card>
        <Card className="text-center p-4">
          <CardContent className="p-0">
            <p className="text-3xl font-bold text-primary">200+</p>
            <p className="text-sm text-muted-foreground">DAX Patterns</p>
          </CardContent>
        </Card>
        <Card className="text-center p-4">
          <CardContent className="p-0">
            <p className="text-3xl font-bold text-primary">70%+</p>
            <p className="text-sm text-muted-foreground">Automation Rate</p>
          </CardContent>
        </Card>
        <Card className="text-center p-4">
          <CardContent className="p-0">
            <p className="text-3xl font-bold text-primary">6</p>
            <p className="text-sm text-muted-foreground">AI Tools</p>
          </CardContent>
        </Card>
      </div>

      {/* Tabbed feature list */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as FeatureCategory)} className="space-y-6">
        <TabsList className="flex flex-wrap h-auto gap-2 bg-transparent p-0">
          {(Object.entries(categoryInfo) as [FeatureCategory, typeof categoryInfo[FeatureCategory]][]).map(([key, info]) => {
            const Icon = info.icon;
            const count = features.filter(f => f.category === key).length;
            return (
              <TabsTrigger
                key={key}
                value={key}
                className="flex items-center gap-2 px-4 py-2 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                data-testid={`tab-${key}`}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{info.label}</span>
                <Badge variant="secondary" className="text-xs">{count}</Badge>
              </TabsTrigger>
            );
          })}
        </TabsList>

        {(Object.keys(categoryInfo) as FeatureCategory[]).map((category) => (
          <TabsContent key={category} value={category} className="space-y-4 data-[state=active]:flex data-[state=active]:flex-col">
            <div className="flex items-center gap-3 pb-2 border-b">
              {(() => {
                const Icon = categoryInfo[category].icon;
                return <Icon className="h-5 w-5 text-primary" />;
              })()}
              <div>
                <h2 className="font-semibold">{categoryInfo[category].label}</h2>
                <p className="text-sm text-muted-foreground">{categoryInfo[category].description}</p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {features.filter(f => f.category === category).map((feature) => (
                <Link key={feature.title} href={feature.link}>
                  <Card className="h-full hover-elevate cursor-pointer transition-all" data-testid={`card-feature-${feature.title.toLowerCase().replace(/\s+/g, '-')}`}>
                    <CardContent className="p-4">
                      <div className="flex items-start gap-3">
                        <div className="p-2 rounded-lg bg-primary/10 shrink-0">
                          <feature.icon className="h-5 w-5 text-primary" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <h3 className="font-medium text-sm">{feature.title}</h3>
                            {feature.badge && (
                              <Badge 
                                variant={feature.badge === "AI" ? "default" : "secondary"} 
                                className={`text-xs ${feature.badge === "AI" ? "bg-gradient-to-r from-violet-500 to-cyan-500" : ""}`}
                              >
                                {feature.badge}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-2">{feature.description}</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </TabsContent>
        ))}
      </Tabs>

      {/* CTA */}
      <Card className="bg-gradient-to-r from-primary/10 to-blue-600/10 border-dashed">
        <CardContent className="p-8 text-center">
          <h2 className="text-2xl font-bold mb-3">Ready to Start Your Migration?</h2>
          <p className="text-muted-foreground mb-6 max-w-xl mx-auto">
            Begin with our guided workflow that takes you step-by-step through 
            discovery, conversion, validation, and deployment.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Link href="/upload">
              <Button size="lg" className="gap-2" data-testid="button-upload-first">
                Upload Your First File
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/command-center">
              <Button variant="outline" size="lg" data-testid="button-command-center">
                Migration Command Center
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
