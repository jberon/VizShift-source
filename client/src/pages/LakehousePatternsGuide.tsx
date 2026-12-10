import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  Database,
  Warehouse,
  Layers,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Zap,
  Shield,
  Globe,
  Server,
  FileCode,
  GitBranch,
  FolderTree,
  Link2,
  Settings,
  DollarSign,
  Clock,
  HardDrive,
  RefreshCw,
  Copy,
  ExternalLink,
  Share2,
  Lock,
  Boxes,
  LayoutGrid,
  FileSpreadsheet,
  Workflow,
  Target,
  TrendingUp,
} from "lucide-react";

interface ArchitecturePattern {
  title: string;
  description: string;
  icon: React.ReactNode;
  benefits: string[];
  considerations: string[];
}

interface MigrationPattern {
  id: string;
  name: string;
  source: string;
  target: string;
  complexity: "Low" | "Medium" | "High";
  description: string;
  steps: string[];
}

interface ShortcutType {
  name: string;
  source: string;
  description: string;
  useCase: string;
  supported: boolean;
}

interface BestPractice {
  category: string;
  title: string;
  description: string;
  recommendation: string;
  impact: "High" | "Medium" | "Low";
}

const architecturePatterns: ArchitecturePattern[] = [
  {
    title: "Medallion Architecture",
    description: "Three-layer data architecture pattern using Bronze, Silver, and Gold zones for progressive data refinement.",
    icon: <Layers className="h-6 w-6" />,
    benefits: [
      "Clear data lineage and quality progression",
      "Replayable data transformations",
      "Separation of raw and curated data",
      "Supports incremental processing",
    ],
    considerations: [
      "Requires careful planning of data zones",
      "May increase storage costs initially",
      "Team training on layer responsibilities",
    ],
  },
  {
    title: "Delta Lake Format",
    description: "Open-source storage layer that brings ACID transactions, scalable metadata handling, and unified streaming/batch processing.",
    icon: <Database className="h-6 w-6" />,
    benefits: [
      "ACID transactions for data reliability",
      "Time travel for data versioning",
      "Schema evolution support",
      "Optimized for both batch and streaming",
    ],
    considerations: [
      "Learning curve for Delta Lake operations",
      "File compaction maintenance needed",
      "Z-ordering for query optimization",
    ],
  },
  {
    title: "OneLake Foundation",
    description: "Single, unified data lake for your entire organization that automatically stores all Fabric data.",
    icon: <Globe className="h-6 w-6" />,
    benefits: [
      "Single source of truth across organization",
      "Automatic data governance",
      "No data duplication across workspaces",
      "Built-in security and compliance",
    ],
    considerations: [
      "Workspace organization strategy needed",
      "Access control planning required",
      "Understanding shortcut patterns",
    ],
  },
];

const migrationPatterns: MigrationPattern[] = [
  {
    id: "qvd-to-delta",
    name: "QVD Data to Delta Lake (via open formats)",
    source: "Qlik QVD Files",
    target: "Delta Tables",
    complexity: "Medium",
    description:
      "A pattern for your data team: export QVD contents to an open format first (QVD is a proprietary binary format Spark cannot read natively), then build Delta tables in Fabric. VizShift itself never writes Delta — its optional movement path orchestrates Fabric Copy jobs (built and stub-verified; the live-tenant run is a pilot step, and each mapping's source-to-destination binding is a one-time manual step in Fabric), and table format is owned by the Fabric destination (see the Data Movement guide).",
    steps: [
      "Export QVD contents to an open format (Qlik STORE where your Qlik release supports it, or VizShift's separately deployed, admin opt-in materialization sidecar for a one-off Parquet snapshot per QVD)",
      "Upload the exported files to a staging area (ADLS or OneLake)",
      "Use a Spark notebook to read the Parquet/CSV exports",
      "Transform and write to Delta tables",
      "Configure incremental refresh policies",
      "Validate data quality and row counts",
    ],
  },
  {
    id: "load-script-to-notebook",
    name: "Qlik Load Script to Spark Notebooks",
    source: "Qlik Load Scripts",
    target: "PySpark Notebooks",
    complexity: "High",
    description: "Convert Qlik's proprietary load script syntax to PySpark transformations.",
    steps: [
      "Parse and analyze Qlik load script structure",
      "Identify data sources and transformations",
      "Map Qlik functions to Spark equivalents",
      "Generate PySpark notebook templates",
      "Implement joins and aggregations in Spark SQL",
      "Configure notebook scheduling in Data Factory",
    ],
  },
  {
    id: "incremental-loads",
    name: "Incremental Load Strategies",
    source: "Full Table Loads",
    target: "Delta Merge Operations",
    complexity: "Medium",
    description: "Implement efficient incremental data loading using Delta Lake merge capabilities.",
    steps: [
      "Identify change detection columns (timestamp, ID)",
      "Configure watermark-based incremental reads",
      "Implement MERGE INTO operations",
      "Set up change data capture (CDC) patterns",
      "Configure Delta Lake auto-optimize",
      "Monitor merge performance metrics",
    ],
  },
  {
    id: "historical-migration",
    name: "Historical Data Migration",
    source: "Historical QVD Archives",
    target: "Partitioned Delta Tables",
    complexity: "High",
    description: "Migrate large historical datasets with proper partitioning and optimization.",
    steps: [
      "Analyze historical data volume and patterns",
      "Design partition strategy (date-based recommended)",
      "Create initial bulk load pipeline",
      "Implement parallel processing for large datasets",
      "Apply Z-order optimization on query columns",
      "Validate historical data integrity",
    ],
  },
  {
    id: "pipeline-patterns",
    name: "Data Pipeline Patterns",
    source: "Qlik Reload Tasks",
    target: "Fabric Data Pipelines",
    complexity: "Medium",
    description: "Convert Qlik's reload task orchestration to Fabric Data Factory pipelines.",
    steps: [
      "Map Qlik task chains to pipeline activities",
      "Configure trigger schedules",
      "Implement error handling and retry logic",
      "Set up pipeline parameters and variables",
      "Configure monitoring and alerting",
      "Test pipeline dependencies and order",
    ],
  },
];

const shortcutTypes: ShortcutType[] = [
  {
    name: "Internal OneLake Shortcut",
    source: "Another Fabric Workspace",
    description: "Reference data from another Lakehouse or Warehouse within your Fabric tenant.",
    useCase: "Share dimension tables across multiple analytics projects",
    supported: true,
  },
  {
    name: "Azure Data Lake Storage (ADLS) Gen2",
    source: "External ADLS Gen2 Account",
    description: "Connect to existing data stored in Azure Data Lake Storage accounts.",
    useCase: "Access existing enterprise data lake without data movement",
    supported: true,
  },
  {
    name: "Amazon S3",
    source: "AWS S3 Buckets",
    description: "Create shortcuts to data stored in Amazon S3 for multi-cloud scenarios.",
    useCase: "Integrate AWS-hosted data into Fabric analytics",
    supported: true,
  },
  {
    name: "Google Cloud Storage",
    source: "GCS Buckets",
    description: "Connect to Google Cloud Storage for data stored in GCP.",
    useCase: "Multi-cloud data integration scenarios",
    supported: true,
  },
  {
    name: "Dataverse",
    source: "Dynamics 365 / Power Platform",
    description: "Access Dataverse tables directly through OneLake shortcuts.",
    useCase: "Integrate Dynamics 365 data for unified analytics",
    supported: true,
  },
];

const bestPractices: BestPractice[] = [
  {
    category: "Data Organization",
    title: "Implement Medallion Architecture",
    description: "Organize data into Bronze (raw), Silver (cleansed), and Gold (curated) layers.",
    recommendation: "Create separate schemas or folders for each layer with clear naming conventions.",
    impact: "High",
  },
  {
    category: "Data Organization",
    title: "Use Consistent Naming Conventions",
    description: "Apply standardized naming patterns across all objects.",
    recommendation: "Use snake_case for tables, prefix with layer (bronze_, silver_, gold_).",
    impact: "Medium",
  },
  {
    category: "Partitioning",
    title: "Date-Based Partitioning for Time Series",
    description: "Partition large tables by date columns for efficient querying.",
    recommendation: "Use year/month/day hierarchy for data with >100M rows per year.",
    impact: "High",
  },
  {
    category: "Partitioning",
    title: "Avoid Over-Partitioning",
    description: "Too many small partitions hurt performance more than help.",
    recommendation: "Target partition sizes of 1GB+ for optimal file sizes.",
    impact: "Medium",
  },
  {
    category: "File Optimization",
    title: "Enable Auto-Optimize",
    description: "Let Delta Lake automatically optimize file sizes and layout.",
    recommendation: "Enable OPTIMIZE and VACUUM operations on a schedule.",
    impact: "High",
  },
  {
    category: "File Optimization",
    title: "Apply Z-Ordering on Query Columns",
    description: "Improve query performance by co-locating related data.",
    recommendation: "Z-order on columns frequently used in WHERE clauses.",
    impact: "Medium",
  },
  {
    category: "Compute & Storage",
    title: "Separate Compute from Storage",
    description: "Leverage Fabric's architecture to scale independently.",
    recommendation: "Use appropriate capacity SKUs for different workload types.",
    impact: "High",
  },
  {
    category: "Compute & Storage",
    title: "Use Shortcuts Instead of Copying",
    description: "Avoid data duplication by using OneLake shortcuts.",
    recommendation: "Create shortcuts for shared dimension tables across workspaces.",
    impact: "High",
  },
  {
    category: "Cost Optimization",
    title: "Monitor Capacity Usage",
    description: "Track and optimize Fabric capacity unit consumption.",
    recommendation: "Use Capacity Metrics app to identify optimization opportunities.",
    impact: "High",
  },
  {
    category: "Cost Optimization",
    title: "Implement Data Retention Policies",
    description: "Remove old data to reduce storage costs.",
    recommendation: "Use Delta Lake VACUUM with retention policies for historical data.",
    impact: "Medium",
  },
];

const lakehouseVsWarehouseComparison = [
  { feature: "Storage Format", lakehouse: "Delta Lake (Parquet)", warehouse: "Proprietary SQL" },
  { feature: "Query Language", lakehouse: "Spark SQL + T-SQL", warehouse: "T-SQL only" },
  { feature: "Streaming Support", lakehouse: "Native streaming", warehouse: "Limited" },
  { feature: "File Access", lakehouse: "Direct file access", warehouse: "SQL access only" },
  { feature: "Schema", lakehouse: "Schema-on-read flexible", warehouse: "Schema-on-write strict" },
  { feature: "Best For", lakehouse: "Data engineering, ML, raw data", warehouse: "BI, structured analytics" },
  { feature: "Performance", lakehouse: "Optimized for large scans", warehouse: "Optimized for queries" },
  { feature: "Direct Lake Mode", lakehouse: "Full support", warehouse: "N/A (uses import)" },
];

const medallionLayers = [
  {
    name: "Bronze",
    color: "bg-amber-600",
    textColor: "text-amber-600",
    bgLight: "bg-amber-500/10",
    description: "Raw data ingestion layer",
    characteristics: [
      "Raw data as-is from source",
      "Append-only pattern",
      "Full audit history",
      "Minimal transformations",
    ],
    examples: ["raw_qvd_sales", "bronze_customer_events", "raw_api_responses"],
  },
  {
    name: "Silver",
    color: "bg-slate-400",
    textColor: "text-slate-500",
    bgLight: "bg-slate-500/10",
    description: "Cleansed and conformed data",
    characteristics: [
      "Data quality applied",
      "Standardized schemas",
      "Deduplication",
      "Type conversions",
    ],
    examples: ["cleansed_sales", "conformed_customers", "validated_orders"],
  },
  {
    name: "Gold",
    color: "bg-yellow-500",
    textColor: "text-yellow-600",
    bgLight: "bg-yellow-500/10",
    description: "Business-ready aggregations",
    characteristics: [
      "Aggregated metrics",
      "Business logic applied",
      "Optimized for BI",
      "Semantic layer ready",
    ],
    examples: ["fact_sales", "dim_customer", "agg_monthly_revenue"],
  },
];

export default function LakehousePatternsGuide() {
  const [activeTab, setActiveTab] = useState("architecture");

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
  };

  return (
    <div className="container mx-auto max-w-7xl space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-orange-500/10 rounded-lg">
              <Database className="h-8 w-8 text-orange-500" />
            </div>
            <h1 className="text-3xl font-bold" data-testid="text-page-title">
              Lakehouse & OneLake Patterns Guide
            </h1>
            <Badge className="bg-orange-500/10 text-orange-600">Fabric</Badge>
          </div>
          <p className="text-muted-foreground text-lg">
            Best practices for migrating to Microsoft Fabric Lakehouse and OneLake architecture
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" data-testid="button-export-guide">
            <Copy className="h-4 w-4 mr-2" />
            Export Guide
          </Button>
          <Button className="bg-orange-500 hover:bg-orange-600" data-testid="button-open-fabric">
            <ExternalLink className="h-4 w-4 mr-2" />
            Open Fabric
          </Button>
        </div>
      </div>

      <Card className="border-orange-200 bg-gradient-to-r from-orange-50 to-amber-50 dark:from-orange-950/30 dark:to-amber-950/30">
        <CardContent className="pt-6">
          <div className="flex items-start gap-4">
            <div className="p-3 bg-orange-500 rounded-lg">
              <Layers className="h-6 w-6 text-white" />
            </div>
            <div className="flex-1">
              <h3 className="text-lg font-semibold mb-2">Why Fabric Lakehouse for Qlik Migration?</h3>
              <p className="text-muted-foreground mb-4">
                Microsoft Fabric Lakehouse combines the best of data lakes and data warehouses, 
                providing a unified platform for data engineering, analytics, and BI. OneLake 
                serves as the single source of truth, eliminating data silos and enabling 
                seamless data sharing across your organization.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-orange-500" />
                  <span className="text-sm">Delta Lake Format</span>
                </div>
                <div className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-orange-500" />
                  <span className="text-sm">OneLake Storage</span>
                </div>
                <div className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-orange-500" />
                  <span className="text-sm">Direct Lake Mode</span>
                </div>
                <div className="flex items-center gap-2">
                  <Link2 className="h-5 w-5 text-orange-500" />
                  <span className="text-sm">Zero-Copy Shortcuts</span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-4" data-testid="tabs-main">
          <TabsTrigger value="architecture" data-testid="tab-architecture">
            <Layers className="h-4 w-4 mr-2" />
            Architecture
          </TabsTrigger>
          <TabsTrigger value="migration" data-testid="tab-migration">
            <Workflow className="h-4 w-4 mr-2" />
            Migration Patterns
          </TabsTrigger>
          <TabsTrigger value="shortcuts" data-testid="tab-shortcuts">
            <Link2 className="h-4 w-4 mr-2" />
            Shortcuts & OneLake
          </TabsTrigger>
          <TabsTrigger value="best-practices" data-testid="tab-best-practices">
            <Target className="h-4 w-4 mr-2" />
            Best Practices
          </TabsTrigger>
        </TabsList>

        <TabsContent value="architecture" className="mt-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-orange-500" />
                  Lakehouse vs Data Warehouse
                </CardTitle>
                <CardDescription>
                  Understanding when to use each approach
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Feature</TableHead>
                        <TableHead>Lakehouse</TableHead>
                        <TableHead>Warehouse</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lakehouseVsWarehouseComparison.map((row, idx) => (
                        <TableRow key={idx} data-testid={`row-comparison-${idx}`}>
                          <TableCell className="font-medium">{row.feature}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="bg-orange-500/10 text-orange-600">
                              {row.lakehouse}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {row.warehouse}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-orange-500" />
                  OneLake Fundamentals
                </CardTitle>
                <CardDescription>
                  The foundation of Fabric data architecture
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <HardDrive className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Single Data Copy</h4>
                    <p className="text-sm text-muted-foreground">
                      One copy of data accessed by all compute engines
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <Shield className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Unified Governance</h4>
                    <p className="text-sm text-muted-foreground">
                      Consistent security and compliance across all data
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <Link2 className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Shortcuts (Zero-Copy)</h4>
                    <p className="text-sm text-muted-foreground">
                      Reference external data without duplication
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <FolderTree className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Hierarchical Namespace</h4>
                    <p className="text-sm text-muted-foreground">
                      Folder-based organization with ADLS Gen2 compatibility
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-orange-500" />
                Medallion Architecture (Bronze/Silver/Gold)
              </CardTitle>
              <CardDescription>
                Progressive data refinement pattern for enterprise data lakes
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {medallionLayers.map((layer) => (
                  <div
                    key={layer.name}
                    className={`p-4 rounded-lg border ${layer.bgLight}`}
                    data-testid={`layer-${layer.name.toLowerCase()}`}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <div className={`w-4 h-4 rounded-full ${layer.color}`} />
                      <h4 className={`font-semibold ${layer.textColor}`}>{layer.name} Layer</h4>
                    </div>
                    <p className="text-sm text-muted-foreground mb-3">{layer.description}</p>
                    <ul className="space-y-1 mb-4">
                      {layer.characteristics.map((char, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-sm">
                          <CheckCircle2 className={`h-4 w-4 mt-0.5 ${layer.textColor}`} />
                          {char}
                        </li>
                      ))}
                    </ul>
                    <div className="border-t pt-3">
                      <p className="text-xs text-muted-foreground mb-1">Example tables:</p>
                      <div className="flex flex-wrap gap-1">
                        {layer.examples.map((ex, idx) => (
                          <Badge key={idx} variant="secondary" className="text-xs">
                            {ex}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex items-center justify-center gap-4 p-4 bg-muted rounded-lg">
                <div className="text-center">
                  <div className="w-24 p-2 bg-amber-600 text-white rounded-lg font-medium">Bronze</div>
                  <p className="text-xs mt-1 text-muted-foreground">Raw</p>
                </div>
                <ArrowRight className="h-5 w-5 text-muted-foreground" />
                <div className="text-center">
                  <div className="w-24 p-2 bg-slate-400 text-white rounded-lg font-medium">Silver</div>
                  <p className="text-xs mt-1 text-muted-foreground">Cleansed</p>
                </div>
                <ArrowRight className="h-5 w-5 text-muted-foreground" />
                <div className="text-center">
                  <div className="w-24 p-2 bg-yellow-500 text-white rounded-lg font-medium">Gold</div>
                  <p className="text-xs mt-1 text-muted-foreground">Business Ready</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {architecturePatterns.map((pattern, idx) => (
              <Card key={idx} data-testid={`pattern-card-${idx}`}>
                <CardHeader>
                  <div className="p-2 bg-orange-500/10 rounded-lg w-fit text-orange-500 mb-2">
                    {pattern.icon}
                  </div>
                  <CardTitle className="text-lg">{pattern.title}</CardTitle>
                  <CardDescription>{pattern.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <h5 className="text-sm font-medium flex items-center gap-1 mb-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500" />
                      Benefits
                    </h5>
                    <ul className="space-y-1">
                      {pattern.benefits.map((b, i) => (
                        <li key={i} className="text-sm text-muted-foreground flex items-start gap-1">
                          <span className="text-green-500">•</span> {b}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h5 className="text-sm font-medium flex items-center gap-1 mb-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500" />
                      Considerations
                    </h5>
                    <ul className="space-y-1">
                      {pattern.considerations.map((c, i) => (
                        <li key={i} className="text-sm text-muted-foreground flex items-start gap-1">
                          <span className="text-yellow-500">•</span> {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="migration" className="mt-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Migration Patterns</p>
                    <p className="text-3xl font-bold" data-testid="stat-patterns">{migrationPatterns.length}</p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-orange-500/10 flex items-center justify-center">
                    <Workflow className="h-6 w-6 text-orange-500" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Low Complexity</p>
                    <p className="text-3xl font-bold text-green-600" data-testid="stat-low-complexity">
                      {migrationPatterns.filter(p => p.complexity === "Low").length}
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                    <CheckCircle2 className="h-6 w-6 text-green-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Medium Complexity</p>
                    <p className="text-3xl font-bold text-amber-600" data-testid="stat-med-complexity">
                      {migrationPatterns.filter(p => p.complexity === "Medium").length}
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-amber-500/10 flex items-center justify-center">
                    <Clock className="h-6 w-6 text-amber-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">High Complexity</p>
                    <p className="text-3xl font-bold text-red-600" data-testid="stat-high-complexity">
                      {migrationPatterns.filter(p => p.complexity === "High").length}
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-red-500/10 flex items-center justify-center">
                    <AlertTriangle className="h-6 w-6 text-red-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-4">
            {migrationPatterns.map((pattern) => (
              <Card key={pattern.id} data-testid={`migration-pattern-${pattern.id}`}>
                <CardHeader>
                  <div className="flex items-center justify-between flex-wrap gap-4">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-orange-500/10 rounded-lg">
                        <GitBranch className="h-5 w-5 text-orange-500" />
                      </div>
                      <div>
                        <CardTitle className="text-lg">{pattern.name}</CardTitle>
                        <CardDescription>{pattern.description}</CardDescription>
                      </div>
                    </div>
                    <Badge
                      className={
                        pattern.complexity === "Low"
                          ? "bg-green-500/10 text-green-600"
                          : pattern.complexity === "Medium"
                          ? "bg-amber-500/10 text-amber-600"
                          : "bg-red-500/10 text-red-600"
                      }
                      data-testid={`badge-complexity-${pattern.id}`}
                    >
                      {pattern.complexity} Complexity
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <div className="flex items-center gap-4 mb-4 p-3 bg-muted rounded-lg">
                        <div className="text-center">
                          <p className="text-xs text-muted-foreground">Source</p>
                          <Badge variant="outline" className="mt-1">{pattern.source}</Badge>
                        </div>
                        <ArrowRight className="h-5 w-5 text-muted-foreground" />
                        <div className="text-center">
                          <p className="text-xs text-muted-foreground">Target</p>
                          <Badge className="bg-orange-500/10 text-orange-600 mt-1">
                            {pattern.target}
                          </Badge>
                        </div>
                      </div>
                    </div>
                    <div>
                      <h4 className="font-medium mb-2 text-sm">Implementation Steps</h4>
                      <ol className="space-y-1">
                        {pattern.steps.map((step, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-sm">
                            <span className="flex-shrink-0 w-5 h-5 bg-orange-500/10 text-orange-600 rounded-full flex items-center justify-center text-xs font-medium">
                              {idx + 1}
                            </span>
                            <span className="text-muted-foreground">{step}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCode className="h-5 w-5 text-orange-500" />
                Sample PySpark Migration Code
              </CardTitle>
              <CardDescription>
                Example code for your data team — it reads a Parquet export of QVD data
                (QVD itself is not Spark-readable) and writes Delta tables
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="bg-muted p-4 rounded-lg relative">
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute top-2 right-2"
                  onClick={() => handleCopyCode(`# Read Parquet exports of QVD data and write to Delta Lake
from pyspark.sql import SparkSession

# Initialize Spark session
spark = SparkSession.builder.getOrCreate()

# Read the Parquet export (QVD data must be exported to Parquet/CSV first)
df = spark.read.format("parquet") \\
    .load("abfss://raw@onelake.dfs.fabric.microsoft.com/qvd_exports/")

# Apply transformations (Bronze -> Silver)
df_cleansed = df \\
    .dropDuplicates() \\
    .filter("record_date IS NOT NULL") \\
    .withColumn("processed_date", current_timestamp())

# Write to Delta Lake (Silver layer)
df_cleansed.write \\
    .format("delta") \\
    .mode("overwrite") \\
    .partitionBy("year", "month") \\
    .save("Tables/silver_sales")

# Optimize for queries
spark.sql("OPTIMIZE silver_sales ZORDER BY (customer_id)")`)}
                  data-testid="button-copy-code"
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <pre className="text-sm overflow-x-auto">
{`# Read Parquet exports of QVD data and write to Delta Lake
from pyspark.sql import SparkSession

# Initialize Spark session
spark = SparkSession.builder.getOrCreate()

# Read the Parquet export (QVD data must be exported to Parquet/CSV first)
df = spark.read.format("parquet") \\
    .load("abfss://raw@onelake.dfs.fabric.microsoft.com/qvd_exports/")

# Apply transformations (Bronze -> Silver)
df_cleansed = df \\
    .dropDuplicates() \\
    .filter("record_date IS NOT NULL") \\
    .withColumn("processed_date", current_timestamp())

# Write to Delta Lake (Silver layer)
df_cleansed.write \\
    .format("delta") \\
    .mode("overwrite") \\
    .partitionBy("year", "month") \\
    .save("Tables/silver_sales")

# Optimize for queries
spark.sql("OPTIMIZE silver_sales ZORDER BY (customer_id)")`}
                </pre>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="shortcuts" className="mt-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Link2 className="h-5 w-5 text-orange-500" />
                    OneLake Shortcuts Concept
                  </CardTitle>
                  <CardDescription>
                    Zero-copy virtualization for data access across sources
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="p-4 bg-orange-500/10 rounded-lg">
                    <h4 className="font-medium mb-2 text-orange-600">What are Shortcuts?</h4>
                    <p className="text-sm text-muted-foreground">
                      Shortcuts are symbolic links that point to data stored in external or internal locations.
                      They allow you to access data without copying it, enabling real-time access to source data
                      while maintaining a unified data catalog in OneLake.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="flex items-start gap-3 p-3 border rounded-lg">
                      <Share2 className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <h4 className="font-medium">Cross-Workspace Sharing</h4>
                        <p className="text-sm text-muted-foreground">
                          Share data between Fabric workspaces without duplication
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3 p-3 border rounded-lg">
                      <Server className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <h4 className="font-medium">External Sources</h4>
                        <p className="text-sm text-muted-foreground">
                          Connect to ADLS Gen2, S3, GCS, and Dataverse
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3 p-3 border rounded-lg">
                      <RefreshCw className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <h4 className="font-medium">Real-Time Access</h4>
                        <p className="text-sm text-muted-foreground">
                          Always access the latest data from source
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3 p-3 border rounded-lg">
                      <DollarSign className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <h4 className="font-medium">Cost Efficient</h4>
                        <p className="text-sm text-muted-foreground">
                          No storage duplication means lower costs
                        </p>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Shortcut Creation</CardTitle>
                <CardDescription>Steps to create shortcuts</CardDescription>
              </CardHeader>
              <CardContent>
                <ol className="space-y-3">
                  {[
                    "Open your Lakehouse in Fabric",
                    "Navigate to Tables or Files section",
                    "Click 'New shortcut' button",
                    "Select source type (OneLake, ADLS, S3)",
                    "Configure connection credentials",
                    "Select target folder/container",
                    "Define shortcut name and path",
                    "Validate and create shortcut",
                  ].map((step, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-sm">
                      <span className="flex-shrink-0 w-6 h-6 bg-orange-500 text-white rounded-full flex items-center justify-center text-xs font-medium">
                        {idx + 1}
                      </span>
                      <span className="mt-0.5">{step}</span>
                    </li>
                  ))}
                </ol>
                <Button className="w-full mt-4 bg-orange-500 hover:bg-orange-600" data-testid="button-create-shortcut">
                  Create New Shortcut
                </Button>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Boxes className="h-5 w-5 text-orange-500" />
                Supported Shortcut Sources
              </CardTitle>
              <CardDescription>
                External and internal data sources for OneLake shortcuts
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Source Type</TableHead>
                    <TableHead>Origin</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Common Use Case</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shortcutTypes.map((shortcut, idx) => (
                    <TableRow key={idx} data-testid={`shortcut-row-${idx}`}>
                      <TableCell className="font-medium">{shortcut.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{shortcut.source}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-xs">
                        {shortcut.description}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{shortcut.useCase}</TableCell>
                      <TableCell>
                        {shortcut.supported ? (
                          <Badge className="bg-green-500/10 text-green-600">
                            <CheckCircle2 className="h-3 w-3 mr-1" />
                            Supported
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Not supported</Badge>
                        )}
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
                <Lock className="h-5 w-5 text-orange-500" />
                Access Control Patterns
              </CardTitle>
              <CardDescription>
                Security best practices for OneLake shortcuts
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-4">
                  <h4 className="font-medium">Workspace-Level Security</h4>
                  <ul className="space-y-2">
                    {[
                      "Assign users to appropriate workspace roles",
                      "Use security groups for role assignments",
                      "Implement least-privilege access model",
                      "Regular access reviews and audits",
                    ].map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <Shield className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-4">
                  <h4 className="font-medium">Data-Level Security</h4>
                  <ul className="space-y-2">
                    {[
                      "Configure RLS on semantic models",
                      "Use Azure AD for authentication",
                      "Apply sensitivity labels for classification",
                      "Monitor access through audit logs",
                    ].map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <Lock className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="best-practices" className="mt-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Total Practices</p>
                    <p className="text-3xl font-bold" data-testid="stat-total-practices">{bestPractices.length}</p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-orange-500/10 flex items-center justify-center">
                    <Target className="h-6 w-6 text-orange-500" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">High Impact</p>
                    <p className="text-3xl font-bold text-green-600" data-testid="stat-high-impact">
                      {bestPractices.filter(p => p.impact === "High").length}
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                    <TrendingUp className="h-6 w-6 text-green-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Categories</p>
                    <p className="text-3xl font-bold text-blue-600">5</p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                    <LayoutGrid className="h-6 w-6 text-blue-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Cost Optimization</p>
                    <p className="text-3xl font-bold text-purple-600">
                      {bestPractices.filter(p => p.category === "Cost Optimization").length}
                    </p>
                  </div>
                  <div className="h-12 w-12 rounded-full bg-purple-500/10 flex items-center justify-center">
                    <DollarSign className="h-6 w-6 text-purple-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {["Data Organization", "Partitioning", "File Optimization", "Compute & Storage", "Cost Optimization"].map(
            (category) => (
              <Card key={category}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {category === "Data Organization" && <FolderTree className="h-5 w-5 text-orange-500" />}
                    {category === "Partitioning" && <LayoutGrid className="h-5 w-5 text-orange-500" />}
                    {category === "File Optimization" && <FileSpreadsheet className="h-5 w-5 text-orange-500" />}
                    {category === "Compute & Storage" && <Server className="h-5 w-5 text-orange-500" />}
                    {category === "Cost Optimization" && <DollarSign className="h-5 w-5 text-orange-500" />}
                    {category}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {bestPractices
                      .filter((p) => p.category === category)
                      .map((practice, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-4 p-4 border rounded-lg"
                          data-testid={`practice-${category.toLowerCase().replace(/ & /g, "-").replace(/ /g, "-")}-${idx}`}
                        >
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <h4 className="font-medium">{practice.title}</h4>
                              <Badge
                                className={
                                  practice.impact === "High"
                                    ? "bg-green-500/10 text-green-600"
                                    : practice.impact === "Medium"
                                    ? "bg-amber-500/10 text-amber-600"
                                    : "bg-slate-500/10 text-slate-600"
                                }
                              >
                                {practice.impact} Impact
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground mb-2">{practice.description}</p>
                            <div className="flex items-start gap-2 p-2 bg-orange-500/5 rounded border border-orange-200 dark:border-orange-800">
                              <Settings className="h-4 w-4 text-orange-500 mt-0.5 flex-shrink-0" />
                              <p className="text-sm text-orange-700 dark:text-orange-400">
                                <strong>Recommendation:</strong> {practice.recommendation}
                              </p>
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                </CardContent>
              </Card>
            )
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-orange-500" />
                Quick Reference Checklist
              </CardTitle>
              <CardDescription>
                Essential checklist for Lakehouse implementation
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h4 className="font-medium mb-3">Before Migration</h4>
                  <ul className="space-y-2">
                    {[
                      "Define medallion layer strategy",
                      "Plan workspace organization",
                      "Identify partitioning columns",
                      "Document naming conventions",
                      "Set up security groups",
                    ].map((item, idx) => (
                      <li key={idx} className="flex items-center gap-2 text-sm">
                        <div className="h-4 w-4 border-2 rounded border-orange-500" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="font-medium mb-3">After Migration</h4>
                  <ul className="space-y-2">
                    {[
                      "Enable auto-optimize on tables",
                      "Configure monitoring alerts",
                      "Implement data retention policies",
                      "Set up capacity monitoring",
                      "Document shortcut dependencies",
                    ].map((item, idx) => (
                      <li key={idx} className="flex items-center gap-2 text-sm">
                        <div className="h-4 w-4 border-2 rounded border-orange-500" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
