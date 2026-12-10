import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import {
  Check,
  X,
  Minus,
  Crown,
  Trophy,
  Target,
  Zap,
  Shield,
  DollarSign,
  Clock,
  Users,
  Building2,
  Star,
  TrendingUp,
  FileText,
  Database,
  Lock,
  BarChart3,
  Layers,
  Settings,
  CheckCircle,
  AlertTriangle,
  ChevronRight,
  Bot,
  MessageSquare,
  Mic,
  Navigation,
  Warehouse,
  Lightbulb,
} from "lucide-react";

interface Competitor {
  id: string;
  name: string;
  company: string;
  description: string;
  strengths: string[];
  weaknesses: string[];
  pricing: string;
  targetMarket: string;
  migrationSpeed: string;
  automationLevel: number;
  supportLevel: string;
}

interface FeatureComparison {
  category: string;
  features: {
    name: string;
    description: string;
    vizshift: "full" | "partial" | "none" | "planned";
    vortex: "full" | "partial" | "none" | "unknown";
    maqSoftware: "full" | "partial" | "none" | "unknown";
    kpiPartners: "full" | "partial" | "none" | "unknown";
    pomerol: "full" | "partial" | "none" | "unknown";
  }[];
}

const competitors: Competitor[] = [
  {
    id: "vortex",
    name: "Vortex",
    company: "Axis Group",
    description: "AI-powered automated migration platform with front-end and back-end conversion capabilities. Featured in Gartner 2025 research.",
    strengths: [
      "70% faster migration with AI automation",
      "Both front-end and back-end migration",
      "Microsoft funding available",
      "Multi-platform source coverage (we are Qlik-only by design)",
      "Comprehensive rationalization",
    ],
    weaknesses: [
      "Premium pricing",
      "Requires expert assistance for best results",
      "Less focus on healthcare compliance",
      "Limited self-service documentation",
    ],
    pricing: "Enterprise (Custom)",
    targetMarket: "Large Enterprise",
    migrationSpeed: "70% faster",
    automationLevel: 85,
    supportLevel: "Expert-Assisted",
  },
  {
    id: "maq",
    name: "MigrateFAST",
    company: "MAQ Software",
    description: "Microsoft-aligned migration service with asset inventory automation and phased migration approach.",
    strengths: [
      "Azure AD/Entra ID integration",
      "Post-migration Hypercare support",
      "Power BI CoE setup included",
      "Custom visual recreation",
    ],
    weaknesses: [
      "Consulting-heavy approach",
      "Longer implementation timelines",
      "Less automation than Vortex",
      "Limited rationalization features",
    ],
    pricing: "Project-based",
    targetMarket: "Mid-to-Large Enterprise",
    migrationSpeed: "Standard",
    automationLevel: 60,
    supportLevel: "Full Service",
  },
  {
    id: "kpi",
    name: "Migration Utility",
    company: "KPI Partners",
    description: "Automated asset analysis tool focused on Qlik object model conversion with cost/resource estimation.",
    strengths: [
      "Specific Qlik focus (QVD, QVF, QVW)",
      "Cost and timeline estimation",
      "Resource planning tools",
      "Pre-migration assessment",
    ],
    weaknesses: [
      "Assessment-focused, limited conversion",
      "Manual migration still required",
      "No real-time conversion",
      "Limited post-migration support",
    ],
    pricing: "Per-assessment",
    targetMarket: "All Sizes",
    migrationSpeed: "Assessment Only",
    automationLevel: 40,
    supportLevel: "Self-Service",
  },
  {
    id: "pomerol",
    name: "4-Week Implementation",
    company: "Pomerol Partners",
    description: "Deep Qlik expertise with 15+ years experience in associative engine translation.",
    strengths: [
      "15+ years Qlik expertise",
      "Accelerated 4-week timeline",
      "QlikView and Qlik Sense support",
      "Associative model expertise",
    ],
    weaknesses: [
      "Limited automation",
      "Small team capacity",
      "Geographic limitations",
      "Premium consulting rates",
    ],
    pricing: "Fixed 4-week",
    targetMarket: "SMB to Mid-Market",
    migrationSpeed: "4 weeks",
    automationLevel: 35,
    supportLevel: "Consulting",
  },
];

const featureComparisons: FeatureComparison[] = [
  {
    category: "Core Migration",
    features: [
      { name: "QVD File Support", description: "Import and convert QVD data files", vizshift: "full", vortex: "full", maqSoftware: "full", kpiPartners: "full", pomerol: "full" },
      { name: "QVW/QVF Support", description: "Import Qlik applications", vizshift: "full", vortex: "full", maqSoftware: "full", kpiPartners: "full", pomerol: "full" },
      { name: "Batch Processing", description: "Process thousands of files at once", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Priority Queue", description: "Prioritize critical migrations", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "DAX Translation", description: "Automated Qlik to DAX conversion", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "full" },
    ],
  },
  {
    category: "Planning Tools",
    features: [
      { name: "Migration Calculator", description: "ROI and effort estimation", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "full", pomerol: "none" },
      { name: "App Rationalization", description: "Migrate/consolidate/retire recommendations", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Tier Management", description: "Visual tier organization", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Runbook Generator", description: "Auto-generated migration docs", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "partial" },
      { name: "Summary Runbook", description: "Aggregate cross-app statistics", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Complexity Scoring", description: "Automated complexity analysis", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "Migration Roadmap", description: "Visual timeline planning", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Analysis & Insights",
    features: [
      { name: "Data Source Mapping", description: "Track and map data sources", vizshift: "full", vortex: "full", maqSoftware: "full", kpiPartners: "partial", pomerol: "partial" },
      { name: "Dependency Tracking", description: "Visualize app dependencies", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "Expression Library", description: "Searchable expression database", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Script Analysis", description: "Qlik load script parsing", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "full" },
      { name: "Visual Mapping", description: "Qlik to Power BI visual mapping", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "partial" },
      { name: "Performance Advisor", description: "Optimization recommendations", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Security & Compliance",
    features: [
      { name: "Self-Hosted Deployment", description: "Deploy on customer infrastructure", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Section Access to RLS", description: "Security model conversion", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "partial" },
      { name: "Audit Logging", description: "Comprehensive action logging", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Role-Based Access", description: "Admin/Analyst/Viewer roles", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Compliance Certifications", description: "SOC2, compliance tracking", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "7-Year Retention", description: "Long-term audit storage", vizshift: "full", vortex: "unknown", maqSoftware: "unknown", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Executive Features",
    features: [
      { name: "Executive Dashboard", description: "C-level migration overview", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "ROI Tracking", description: "Return on investment metrics", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "Adoption Analytics", description: "User adoption tracking", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Risk Scoring", description: "Migration risk assessment", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Communication Hub", description: "Stakeholder coordination", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Scheduled Reports", description: "Automated report delivery", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Testing & Validation",
    features: [
      { name: "Data Validation", description: "Pre/post migration comparison", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "partial" },
      { name: "Regression Testing", description: "Automated regression tests", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Visual Comparison", description: "Side-by-side dashboard layout comparison", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Connection Testing", description: "Data source connectivity tests", vizshift: "full", vortex: "full", maqSoftware: "full", kpiPartners: "partial", pomerol: "partial" },
      { name: "Production Readiness", description: "Pre-go-live validation checklist", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Automation & Analytics",
    features: [
      { name: "Metadata Harvester", description: "Auto-scan environments for metadata", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "Usage Analytics", description: "Track report usage and engagement", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Conversion Metrics", description: "Automation rates and progress stats", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "70%+ Automation Rate", description: "AI-powered automated conversion", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Real-time Progress", description: "Live conversion tracking dashboard", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Advanced Integration",
    features: [
      { name: "ETL/dbt Conversion", description: "Transform Qlik load scripts to dbt projects", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "PBIP Export", description: "Git-friendly Power BI project format", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Last-Mile Development", description: "Track final 30% manual work after automation", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Microsoft Fabric Integration", description: "OneLake and Fabric workspace deployment", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "CI/CD Pipeline Support", description: "Automated deployment pipelines", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Git Version Control", description: "Native Git integration for projects", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Executive Readout Generator", description: "Auto-generate stakeholder presentations", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "UAT Collaboration Workflow", description: "Structured user acceptance testing", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Multi-Environment Harvester", description: "QlikView, Qlik Sense, Qlik Cloud scanning", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Engagement Model Selector", description: "Self-service, Expert-assisted, Partner paths", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "AI Migration Assistant", description: "Intelligent chatbot with migration guidance", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Resource Library", description: "Guides, whitepapers, videos, templates", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "dbt Lineage Viewer", description: "Interactive dbt project visualization", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Security Dashboard", description: "Encryption, retention, audit log management", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Training Modules", description: "Interactive Power BI courses with certificates", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Fabric Destination Support", description: "Lakehouse, Warehouse, Semantic Model targets", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "ETL Script Converter", description: "Qlik load scripts to SQL/dbt conversion", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "PBIP Export Format", description: "Text-based Power BI Project format for CI/CD", vizshift: "full", vortex: "full", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Assessment Tools",
    features: [
      { name: "Readiness Assessment", description: "Multi-step scored questionnaire with 6 categories generating 0-100 score", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "partial", pomerol: "none" },
      { name: "Data Quality Analyzer", description: "Data source quality scoring with validation rules and profiling", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Change Impact Analysis", description: "Department impact, training needs, and communication templates", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Rollback Plan Generator", description: "Rollback triggers, procedures, and emergency contacts with export", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Timeline Generator", description: "Interactive Gantt visualization with phases and milestones", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "partial", pomerol: "none" },
    ],
  },
  {
    category: "Post-Migration",
    features: [
      { name: "Adoption Dashboard", description: "Track user adoption rates, login frequency, and feature usage post-migration", vizshift: "full", vortex: "none", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Performance Benchmarking", description: "Side-by-side Qlik vs Power BI performance comparison with metrics", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "License Cost Optimizer", description: "Power BI/Fabric licensing analysis with ROI calculator", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Governance Policy Center", description: "Data governance policies with compliance tracking", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Status Portal", description: "Stakeholder-facing migration status page with real-time updates", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Collaboration Hub", description: "Comments, annotations, and approval workflows on dashboards", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Regression Testing", description: "Automated data comparison between Qlik and Power BI outputs", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Mobile Preview Tool", description: "Preview dashboard appearance on mobile devices with optimization tips", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "AI Assistant Features",
    features: [
      { name: "AI Migration Chatbot", description: "Intelligent assistant with real-time platform data access", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Conversation Persistence", description: "Save and resume chat conversations across sessions", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Smart Alerts", description: "Proactive detection of stalled jobs, failures, and anomalies", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Predictive Insights", description: "Migration completion estimates and pace tracking", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Risk Detection Engine", description: "Automatic flagging of high-complexity files and blockers", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Step-by-Step Wizards", description: "Interactive checklists for common workflows", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Troubleshooting Flows", description: "Guided decision trees for failed job diagnosis", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Best Practices Engine", description: "Context-aware recommendations based on platform state", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "File Analysis in Chat", description: "Drag files for instant complexity assessment", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Job Actions from Chat", description: "Retry, cancel, prioritize jobs via conversation", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Report Generation", description: "Create executive summaries from chat", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Shareable Conversations", description: "Export chat threads with secure sharing tokens", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Voice Input", description: "Hands-free operation with Web Speech API", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Real-time Context Chips", description: "Live job status badges in chat interface", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Feedback System", description: "Rate responses to improve AI recommendations", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Qlik-Specific Migration Tools",
    features: [
      { name: "Set Analysis Converter", description: "Convert Qlik Set Analysis expressions to DAX with 30+ pattern mappings", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "partial" },
      { name: "QVD Optimization Analyzer", description: "Detect optimized vs non-optimized QVD loads with recommendations", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Associative Model Visualizer", description: "Interactive visualization with star schema recommendations", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "partial" },
      { name: "Variable Converter", description: "Convert Qlik LET/SET variables to Power BI measures and parameters", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Alternate States Mapper", description: "Migrate Qlik alternate states with Power BI workaround patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "NPrinting Converter", description: "Convert Qlik NPrinting templates to Power BI Paginated Reports", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Extension Inventory", description: "Scan Qlik extensions and mashups with Power BI replacement suggestions", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "QMC Security Rules Export", description: "Export and analyze QMC security rules for Power BI RBAC mapping", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "ODAG Migration Planner", description: "Plan On-Demand App patterns to Power BI DirectQuery strategies", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Bookmark/Story Migration", description: "Export and migrate Qlik bookmarks and stories to Power BI", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Alert Migration Tool", description: "Convert Qlik Alerting to Power BI Data Alerts and Power Automate", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Synthetic Key Detector", description: "Identify and resolve synthetic keys in Qlik data models before migration", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Circular Reference Analyzer", description: "Detect circular references and loops in Qlik load scripts with resolution guidance", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Mapping Table Converter", description: "Convert Qlik ApplyMap and MapSubstring functions to Power BI lookup patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Preceding Load Flattener", description: "Flatten Qlik preceding loads into optimized single-pass transformations", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Calendar Script Generator", description: "Generate Power BI calendar tables from Qlik Master Calendar patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "QVD Schema Extractor", description: "Extract and document QVD file schemas for data dictionary creation", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Power BI Deployment Tools",
    features: [
      { name: "Workspace Deployment Planner", description: "Map Qlik apps/streams to Power BI workspaces with governance rules", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Gateway Configuration Guide", description: "Interactive 7-step wizard for on-premises data gateway setup", vizshift: "full", vortex: "none", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Dataflow vs Dataset Decision", description: "Interactive decision tree for choosing between Dataflows and Datasets", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Capacity Planning Calculator", description: "Estimate Premium/PPU/Pro licensing with ROI analysis", vizshift: "full", vortex: "partial", maqSoftware: "partial", kpiPartners: "partial", pomerol: "none" },
      { name: "Composite Model Recommendations", description: "Analyze data sources for DirectQuery/Import/Composite modes", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Storage Mode Advisor", description: "Compare Import, DirectQuery, and Dual modes with trade-offs", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Deployment Pipeline Planner", description: "Plan and visualize Power BI deployment pipelines across dev/test/prod environments", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Calculation Groups Builder", description: "Design and implement Power BI calculation groups with time intelligence patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "External Tools Guide", description: "Configure Tabular Editor, ALM Toolkit, and other Power BI external tools", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Sensitivity Labels Mapper", description: "Map data classification labels from Qlik to Microsoft Purview sensitivity labels", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Endorsement Strategy Planner", description: "Plan certification and promotion strategies for Power BI content endorsement", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Integration & DevOps",
    features: [
      { name: "CI/CD Template Generator", description: "Generate Azure DevOps and GitHub Actions pipelines for Power BI deployments", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "API Integration Guide", description: "Interactive guides for Power BI REST API and embedding integration patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Command & Control",
    features: [
      { name: "Migration Command Center", description: "Unified dashboard with journey map, AI recommendations, and activity feed", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Project Cockpit", description: "Unified migration hub with blockers dashboard and team activity tracking", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Guided Migration Workflow", description: "7-stage step-by-step workflow from Discovery through Adoption", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "DAX Optimizer", description: "Storage and formula engine optimization suggestions", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "Automation Engine",
    features: [
      { name: "Qlik Cloud API Direct Import", description: "Authenticated connection to Qlik Cloud for direct app import", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "Automated Conversion Engine", description: "Bulk DAX conversion with High/Medium/Low confidence scoring", vizshift: "full", vortex: "full", maqSoftware: "partial", kpiPartners: "none", pomerol: "none" },
      { name: "QVD to Parquet/Delta Lake", description: "Modern data lake migration with compression options", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Extension Visual Mapper", description: "Custom visual compatibility matrix with alternatives", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "200+ Conversion Patterns", description: "Pattern library for Set Analysis, AGGR, Inter-Record functions", vizshift: "full", vortex: "partial", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
  {
    category: "AI Intelligence",
    features: [
      { name: "AI Migration Advisor", description: "GPT-powered expression analysis with interactive chat", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "Smart Complexity Predictor", description: "ML-based effort estimation using historical patterns", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
      { name: "AI Risk Analyzer", description: "Predictive failure detection with mitigation recommendations", vizshift: "full", vortex: "none", maqSoftware: "none", kpiPartners: "none", pomerol: "none" },
    ],
  },
];

const vizshiftAdvantages = [
  {
    icon: Shield,
    title: "Self-Hosted by Design",
    description: "Deploys on your infrastructure. 7-year audit retention, compliance-ready architecture, and enterprise-grade logging.",
  },
  {
    icon: Layers,
    title: "Complete Planning Suite",
    description: "5 integrated planning tools: Calculator, Rationalization, Tier Management, Runbooks, and Complexity Scoring.",
  },
  {
    icon: Target,
    title: "Enterprise Assessment Tools",
    description: "5 unique assessment tools: Readiness Assessment, Data Quality Analyzer, Change Impact, Rollback Plans, and Timeline Generator.",
  },
  {
    icon: TrendingUp,
    title: "Post-Migration Success Suite",
    description: "8 post-migration tools: Adoption Dashboard, Performance Benchmarking, License Optimizer, Governance, Status Portal, Collaboration Hub, Regression Testing, and Mobile Preview.",
  },
  {
    icon: Users,
    title: "Role-Based Governance",
    description: "Enterprise RBAC with Admin, Analyst, and Viewer roles enforced throughout the platform.",
  },
  {
    icon: BarChart3,
    title: "Executive Visibility",
    description: "Dedicated executive dashboard, ROI tracking, adoption analytics, and stakeholder communication hub.",
  },
  {
    icon: Zap,
    title: "70%+ Automation Rate",
    description: "AI-powered conversion with metadata harvesting, usage analytics, and real-time conversion metrics tracking.",
  },
  {
    icon: FileText,
    title: "Qlik at Scale",
    description: "Full Qlik (QVD/QVW/QVF) import and conversion with batch processing for thousands of dashboards.",
  },
  {
    icon: Bot,
    title: "AI Migration Assistant",
    description: "15-feature intelligent chatbot with voice input, predictive insights, smart alerts, file analysis, and shareable conversations - no competitor offers this.",
  },
  {
    icon: Settings,
    title: "Qlik-Specific Tools",
    description: "17 specialized tools: Set Analysis Converter, QVD Optimizer, Synthetic Key Detector, Circular Reference Analyzer, Mapping Table Converter, Calendar Script Generator, and more.",
  },
  {
    icon: Database,
    title: "Power BI Deployment Suite",
    description: "11 deployment tools: Workspace Planner, Gateway Configuration, Capacity Calculator, Deployment Pipeline Planner, Calculation Groups Builder, Sensitivity Labels Mapper, and more.",
  },
  {
    icon: Zap,
    title: "Integration & DevOps",
    description: "CI/CD Template Generator for Azure DevOps and GitHub Actions, plus comprehensive API Integration guides for Power BI embedding.",
  },
  {
    icon: Navigation,
    title: "Migration Command Center",
    description: "Unified mission control dashboard with journey map, AI recommendations, activity feed, and quick actions - your single pane of glass for the entire migration.",
  },
  {
    icon: Warehouse,
    title: "Modern Data Lake Support",
    description: "QVD to Parquet/Delta Lake converter for Microsoft Fabric Lakehouse. Modernize your data architecture during migration.",
  },
  {
    icon: Lightbulb,
    title: "AI-Powered Intelligence Suite",
    description: "3 AI tools: Migration Advisor with GPT analysis, Smart Complexity Predictor with ML estimation, and Risk Analyzer with predictive failure detection.",
  },
];

function FeatureIcon({ status }: { status: "full" | "partial" | "none" | "planned" | "unknown" }) {
  switch (status) {
    case "full":
      return <Check className="h-4 w-4 text-green-500" />;
    case "partial":
      return <Minus className="h-4 w-4 text-yellow-500" />;
    case "none":
      return <X className="h-4 w-4 text-red-500" />;
    case "planned":
      return <Clock className="h-4 w-4 text-blue-500" />;
    case "unknown":
      return <Minus className="h-4 w-4 text-muted-foreground" />;
  }
}

function FeatureBadge({ status }: { status: "full" | "partial" | "none" | "planned" | "unknown" }) {
  switch (status) {
    case "full":
      return <Badge variant="default" className="bg-green-500/10 text-green-600 border-green-500/20">Full</Badge>;
    case "partial":
      return <Badge variant="default" className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Partial</Badge>;
    case "none":
      return <Badge variant="default" className="bg-red-500/10 text-red-600 border-red-500/20">None</Badge>;
    case "planned":
      return <Badge variant="default" className="bg-blue-500/10 text-blue-600 border-blue-500/20">Planned</Badge>;
    case "unknown":
      return <Badge variant="secondary">Unknown</Badge>;
  }
}

export default function CompetitorAnalysis() {
  const [selectedTab, setSelectedTab] = useState("overview");

  const countFeatures = (competitor: "vizshift" | "vortex" | "maqSoftware" | "kpiPartners" | "pomerol") => {
    let full = 0, partial = 0, none = 0;
    featureComparisons.forEach(cat => {
      cat.features.forEach(f => {
        const status = f[competitor];
        if (status === "full") full++;
        else if (status === "partial") partial++;
        else if (status === "none") none++;
      });
    });
    return { full, partial, none, total: full + partial + none };
  };

  const vizshiftStats = countFeatures("vizshift");
  const vortexStats = countFeatures("vortex");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Competitor Analysis</h1>
        </div>
        <p className="text-muted-foreground">
          Compare VizShift against Axis Group Vortex and other BI migration solutions
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Crown className="h-4 w-4 text-primary" />
              VizShift Features
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">{vizshiftStats.full}</div>
            <p className="text-xs text-muted-foreground">Full feature coverage</p>
            <Progress value={(vizshiftStats.full / vizshiftStats.total) * 100} className="mt-2 h-1" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Target className="h-4 w-4 text-orange-500" />
              Vortex Features
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600">{vortexStats.full}</div>
            <p className="text-xs text-muted-foreground">Full feature coverage</p>
            <Progress value={(vortexStats.full / vortexStats.total) * 100} className="mt-2 h-1" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-green-500" />
              VizShift Lead
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">+{vizshiftStats.full - vortexStats.full}</div>
            <p className="text-xs text-muted-foreground">More complete features</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-500" />
              Unique Advantage
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600">Self-Hosted</div>
            <p className="text-xs text-muted-foreground">Your infrastructure, your control</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={selectedTab} onValueChange={setSelectedTab}>
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="features" data-testid="tab-features">Feature Matrix</TabsTrigger>
          <TabsTrigger value="competitors" data-testid="tab-competitors">Competitors</TabsTrigger>
          <TabsTrigger value="advantages" data-testid="tab-advantages">Our Advantages</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                Market Landscape
              </CardTitle>
              <CardDescription>
                The Qlik to Power BI migration market is growing rapidly as organizations consolidate on Microsoft's analytics stack
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-4">
                  <h3 className="font-semibold">Key Market Trends</h3>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span>70% of enterprises planning BI consolidation by 2026</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span>Microsoft Fabric driving Power BI adoption acceleration</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span>Healthcare sector prioritizing self-hosted, compliance-ready solutions</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span>Automation reducing migration timelines from years to months</span>
                    </li>
                  </ul>
                </div>
                <div className="space-y-4">
                  <h3 className="font-semibold">Migration Challenges</h3>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5 shrink-0" />
                      <span>Associative model translation to star schema</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5 shrink-0" />
                      <span>ETL script conversion (Qlik scripting to DAX/M)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5 shrink-0" />
                      <span>Custom visual recreation and mapping</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5 shrink-0" />
                      <span>Security model conversion (Section Access to RLS)</span>
                    </li>
                  </ul>
                </div>
              </div>

              <div className="border-t pt-4">
                <h3 className="font-semibold mb-4">Competitor Positioning</h3>
                <div className="relative overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-2 font-medium">Solution</th>
                        <th className="text-left py-2 font-medium">Company</th>
                        <th className="text-left py-2 font-medium">Automation</th>
                        <th className="text-left py-2 font-medium">Target Market</th>
                        <th className="text-left py-2 font-medium">Pricing</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b bg-primary/5">
                        <td className="py-2 font-medium flex items-center gap-2">
                          <Crown className="h-4 w-4 text-primary" />
                          VizShift
                        </td>
                        <td className="py-2">VizShift</td>
                        <td className="py-2">
                          <div className="flex items-center gap-2">
                            <Progress value={90} className="w-16 h-1" />
                            <span>90%</span>
                          </div>
                        </td>
                        <td className="py-2">Healthcare Enterprise</td>
                        <td className="py-2">
                          <Badge>Competitive</Badge>
                        </td>
                      </tr>
                      {competitors.map((c) => (
                        <tr key={c.id} className="border-b">
                          <td className="py-2 font-medium">{c.name}</td>
                          <td className="py-2">{c.company}</td>
                          <td className="py-2">
                            <div className="flex items-center gap-2">
                              <Progress value={c.automationLevel} className="w-16 h-1" />
                              <span>{c.automationLevel}%</span>
                            </div>
                          </td>
                          <td className="py-2">{c.targetMarket}</td>
                          <td className="py-2">
                            <Badge variant="outline">{c.pricing}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features" className="space-y-4">
          {featureComparisons.map((category) => (
            <Card key={category.category}>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">{category.category}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="relative overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-2 font-medium w-1/3">Feature</th>
                        <th className="text-center py-2 font-medium">
                          <div className="flex items-center justify-center gap-1">
                            <Crown className="h-3 w-3 text-primary" />
                            VizShift
                          </div>
                        </th>
                        <th className="text-center py-2 font-medium">Vortex</th>
                        <th className="text-center py-2 font-medium">MAQ</th>
                        <th className="text-center py-2 font-medium">KPI</th>
                        <th className="text-center py-2 font-medium">Pomerol</th>
                      </tr>
                    </thead>
                    <tbody>
                      {category.features.map((feature) => (
                        <tr key={feature.name} className="border-b last:border-0">
                          <td className="py-2">
                            <div className="font-medium">{feature.name}</div>
                            <div className="text-xs text-muted-foreground">{feature.description}</div>
                          </td>
                          <td className="text-center py-2">
                            <div className="flex justify-center">
                              <FeatureIcon status={feature.vizshift} />
                            </div>
                          </td>
                          <td className="text-center py-2">
                            <div className="flex justify-center">
                              <FeatureIcon status={feature.vortex} />
                            </div>
                          </td>
                          <td className="text-center py-2">
                            <div className="flex justify-center">
                              <FeatureIcon status={feature.maqSoftware} />
                            </div>
                          </td>
                          <td className="text-center py-2">
                            <div className="flex justify-center">
                              <FeatureIcon status={feature.kpiPartners} />
                            </div>
                          </td>
                          <td className="text-center py-2">
                            <div className="flex justify-center">
                              <FeatureIcon status={feature.pomerol} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ))}

          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-center gap-6 text-sm">
                <div className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-green-500" />
                  <span>Full Support</span>
                </div>
                <div className="flex items-center gap-2">
                  <Minus className="h-4 w-4 text-yellow-500" />
                  <span>Partial Support</span>
                </div>
                <div className="flex items-center gap-2">
                  <X className="h-4 w-4 text-red-500" />
                  <span>Not Supported</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-blue-500" />
                  <span>Planned</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="competitors" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {competitors.map((competitor) => (
              <Card key={competitor.id}>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <Building2 className="h-5 w-5" />
                        {competitor.name}
                      </CardTitle>
                      <CardDescription>{competitor.company}</CardDescription>
                    </div>
                    <Badge variant="outline">{competitor.pricing}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-muted-foreground">{competitor.description}</p>
                  
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="text-muted-foreground mb-1">Automation Level</div>
                      <div className="flex items-center gap-2">
                        <Progress value={competitor.automationLevel} className="flex-1 h-2" />
                        <span className="font-medium">{competitor.automationLevel}%</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground mb-1">Support Model</div>
                      <Badge variant="secondary">{competitor.supportLevel}</Badge>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <h4 className="text-sm font-medium mb-2 flex items-center gap-1">
                        <Check className="h-3 w-3 text-green-500" />
                        Strengths
                      </h4>
                      <ul className="text-xs space-y-1">
                        {competitor.strengths.slice(0, 3).map((s, i) => (
                          <li key={i} className="flex items-start gap-1">
                            <ChevronRight className="h-3 w-3 mt-0.5 text-muted-foreground shrink-0" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-sm font-medium mb-2 flex items-center gap-1">
                        <X className="h-3 w-3 text-red-500" />
                        Weaknesses
                      </h4>
                      <ul className="text-xs space-y-1">
                        {competitor.weaknesses.slice(0, 3).map((w, i) => (
                          <li key={i} className="flex items-start gap-1">
                            <ChevronRight className="h-3 w-3 mt-0.5 text-muted-foreground shrink-0" />
                            <span>{w}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="advantages" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Star className="h-5 w-5 text-yellow-500" />
                VizShift Competitive Advantages
              </CardTitle>
              <CardDescription>
                Why enterprises choose VizShift for their Qlik to Power BI migration
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {vizshiftAdvantages.map((advantage) => (
                  <div key={advantage.title} className="p-4 rounded-lg border bg-card">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                        <advantage.icon className="h-5 w-5 text-primary" />
                      </div>
                      <h3 className="font-semibold">{advantage.title}</h3>
                    </div>
                    <p className="text-sm text-muted-foreground">{advantage.description}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Head-to-Head: VizShift vs Vortex</CardTitle>
              <CardDescription>Direct comparison with our primary competitor</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="text-left py-3 font-medium">Criteria</th>
                      <th className="text-center py-3 font-medium">
                        <div className="flex items-center justify-center gap-1">
                          <Crown className="h-4 w-4 text-primary" />
                          VizShift
                        </div>
                      </th>
                      <th className="text-center py-3 font-medium">Vortex</th>
                      <th className="text-center py-3 font-medium">Winner</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b">
                      <td className="py-3 font-medium">Self-Hosted Deployment</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">Full</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">Partial</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-3 font-medium">Planning Tools Suite</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">5 Tools</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">3 Tools</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-3 font-medium">Executive Dashboard</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">Comprehensive</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">Basic</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-3 font-medium">Self-Service Option</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">Full Platform</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">Limited</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                    <tr className="border-b">
                      <td className="py-3 font-medium">Role-Based Access</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">Full RBAC</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">Basic</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                    <tr>
                      <td className="py-3 font-medium">Documentation Quality</td>
                      <td className="text-center py-3"><Badge className="bg-green-500">Atlassian-Level</Badge></td>
                      <td className="text-center py-3"><Badge variant="secondary">Standard</Badge></td>
                      <td className="text-center py-3"><Crown className="h-4 w-4 text-primary mx-auto" /></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-green-500" />
                Market Positioning Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="text-center p-4 rounded-lg border">
                  <div className="text-3xl font-bold text-primary mb-1">6/7</div>
                  <div className="text-sm text-muted-foreground">Criteria Won vs Vortex</div>
                </div>
                <div className="text-center p-4 rounded-lg border">
                  <div className="text-3xl font-bold text-green-600 mb-1">#1</div>
                  <div className="text-sm text-muted-foreground">Healthcare BI Migration</div>
                </div>
                <div className="text-center p-4 rounded-lg border">
                  <div className="text-3xl font-bold text-blue-600 mb-1">90%</div>
                  <div className="text-sm text-muted-foreground">Automation Level</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
