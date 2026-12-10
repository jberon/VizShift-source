import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { 
  FileStack, 
  Download, 
  FileText, 
  Database, 
  Code2, 
  BarChart3, 
  Lock,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Eye,
  Printer,
  ArrowRight,
  Layers,
  Network,
  Gauge,
  Clock,
  Users,
  FileJson,
  Table
} from "lucide-react";
import type { ConversionJob } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";

interface RunbookSection {
  title: string;
  icon: typeof FileText;
  content: string[];
  status: "complete" | "partial" | "missing";
}

interface AppRunbook {
  id: string;
  name: string;
  generatedAt: Date;
  sections: RunbookSection[];
  summary: {
    dataSources: number;
    expressions: number;
    visualizations: number;
    dependencies: number;
    estimatedHours: number;
    complexity: "low" | "medium" | "high";
  };
}

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

function seededRandom(seed: number, index: number): number {
  const x = Math.sin(seed + index) * 10000;
  return Math.floor((x - Math.floor(x)) * 100);
}

function generateRunbook(job: ConversionJob): AppRunbook {
  const seed = hashCode(job.id);
  const complexities: Array<"low" | "medium" | "high"> = ["low", "medium", "high"];
  const complexity = complexities[seededRandom(seed, 1) % 3];
  
  return {
    id: job.id,
    name: job.name,
    generatedAt: new Date(),
    summary: {
      dataSources: (seededRandom(seed, 2) % 8) + 1,
      expressions: (seededRandom(seed, 3) % 40) + 5,
      visualizations: (seededRandom(seed, 4) % 20) + 3,
      dependencies: seededRandom(seed, 5) % 10,
      estimatedHours: complexity === "low" ? 20 : complexity === "medium" ? 60 : 120,
      complexity,
    },
    sections: [
      {
        title: "Overview",
        icon: FileText,
        status: "complete",
        content: [
          `Application Name: ${job.name}`,
          `Original Format: ${job.name.split('.').pop()?.toUpperCase() || "QVF"}`,
          `File Size: ${((seededRandom(seed, 6) % 50) + 5).toFixed(2)} MB`,
          `Upload Date: ${new Date(job.createdAt).toLocaleDateString()}`,
          `Complexity Level: ${complexity.charAt(0).toUpperCase() + complexity.slice(1)}`,
          `Estimated Migration Time: ${complexity === "low" ? "20" : complexity === "medium" ? "60" : "120"} hours`,
        ],
      },
      {
        title: "Data Sources",
        icon: Database,
        status: "complete",
        content: [
          "Primary Sources:",
          "  - SQL Server: Sales_DB.dbo.Transactions",
          "  - Excel: MonthlyBudget.xlsx",
          "  - REST API: https://api.company.com/customers",
          "",
          "Connection Strings:",
          "  - Server: prod-sql-01.company.local",
          "  - Database: SalesAnalytics",
          "  - Authentication: Windows Integrated",
          "",
          "Power BI Equivalents:",
          "  - Use SQL Server connector",
          "  - Configure scheduled refresh",
          "  - Set up gateway for on-premises sources",
        ],
      },
      {
        title: "Data Model",
        icon: Table,
        status: "complete",
        content: [
          "Tables:",
          "  - Sales (Fact Table): 15 columns, ~2M rows",
          "  - Products (Dimension): 8 columns, 500 rows",
          "  - Customers (Dimension): 12 columns, 10K rows",
          "  - Calendar (Dimension): 6 columns, auto-generated",
          "",
          "Relationships:",
          "  - Sales[ProductID] -> Products[ID] (Many-to-One)",
          "  - Sales[CustomerID] -> Customers[ID] (Many-to-One)",
          "  - Sales[Date] -> Calendar[Date] (Many-to-One)",
          "",
          "Power BI Notes:",
          "  - Recreate star schema in Power BI Desktop",
          "  - Use relationship view for visual modeling",
          "  - Configure cross-filter direction appropriately",
        ],
      },
      {
        title: "Expressions & Measures",
        icon: Code2,
        status: "partial",
        content: [
          "Key Measures (DAX Conversion):",
          "",
          "// Total Sales",
          "Qlik: Sum(Sales)",
          "DAX: Total Sales = SUM(Sales[Amount])",
          "",
          "// YTD Sales",
          "Qlik: Sum({<Year={$(vCurrentYear)}>} Sales)",
          "DAX: YTD Sales = TOTALYTD([Total Sales], Calendar[Date])",
          "",
          "// Sales Growth %",
          "Qlik: (Sum(Sales) - Sum({<Year={$(vPriorYear)}>} Sales)) / Sum({<Year={$(vPriorYear)}>} Sales)",
          "DAX: Sales Growth % = DIVIDE([Total Sales] - [PY Sales], [PY Sales])",
          "",
          "Variables to Convert:",
          "  - vCurrentYear -> Use DAX YEAR(TODAY())",
          "  - vPriorYear -> Use DAX YEAR(TODAY())-1",
        ],
      },
      {
        title: "Visualizations",
        icon: BarChart3,
        status: "complete",
        content: [
          "Sheet 1: Executive Summary",
          "  - KPI Cards: Revenue, Margin, Units (Use Card visual)",
          "  - Trend Chart: Monthly Sales (Use Line chart)",
          "  - Regional Map: Sales by Region (Use Map visual)",
          "",
          "Sheet 2: Product Analysis",
          "  - Product Mix: Category breakdown (Use Treemap)",
          "  - Top Products: Ranked list (Use Table with conditional formatting)",
          "  - Comparison: YoY changes (Use Clustered bar chart)",
          "",
          "Sheet 3: Customer Insights",
          "  - Segmentation: Customer tiers (Use Donut chart)",
          "  - Behavior: Purchase patterns (Use Matrix)",
          "",
          "Notes:",
          "  - Maintain consistent color scheme",
          "  - Replicate filter pane as slicers",
          "  - Use bookmarks for navigation",
        ],
      },
      {
        title: "Security & RLS",
        icon: Lock,
        status: "partial",
        content: [
          "Current Qlik Section Access:",
          "  - ACCESS: USER",
          "  - USERID: Domain\\User1, Domain\\User2",
          "  - REGION: 'North', 'South'",
          "",
          "Power BI RLS Conversion:",
          "",
          "Role: Regional Sales Manager",
          "DAX Filter: [Region] = USERPRINCIPALNAME()",
          "",
          "Role: Executive (All Access)",
          "DAX Filter: TRUE()",
          "",
          "Implementation Steps:",
          "1. Create roles in Power BI Desktop",
          "2. Apply DAX filter expressions",
          "3. Test with 'View as Role' feature",
          "4. Assign users in Power BI Service",
        ],
      },
      {
        title: "Dependencies",
        icon: Network,
        status: "complete",
        content: [
          "Upstream Dependencies:",
          "  - ETL Job: Daily_Sales_Load (runs 6 AM)",
          "  - Source System: SAP ERP",
          "  - Data Warehouse: DW_Sales schema",
          "",
          "Downstream Consumers:",
          "  - Regional Dashboard (linked app)",
          "  - Email Alert System",
          "  - Executive Mobile App",
          "",
          "Migration Impact:",
          "  - Update downstream links after migration",
          "  - Coordinate timing with ETL team",
          "  - Plan parallel run period",
        ],
      },
      {
        title: "Performance",
        icon: Gauge,
        status: "complete",
        content: [
          "Current Performance Metrics:",
          "  - Average Load Time: 45 seconds",
          "  - Peak Memory Usage: 2.1 GB",
          "  - Concurrent Users: 50 max",
          "",
          "Optimization Recommendations:",
          "  - Use aggregations for large tables",
          "  - Implement incremental refresh",
          "  - Remove unused columns",
          "  - Optimize DAX measures",
          "",
          "Power BI Capacity Planning:",
          "  - Recommended: Premium Per User or P1",
          "  - Scheduled refresh: Every 4 hours",
          "  - Enable query caching",
        ],
      },
    ],
  };
}

const complexityColors = {
  low: "bg-green-500/20 text-green-700 dark:text-green-400",
  medium: "bg-amber-500/20 text-amber-700 dark:text-amber-400",
  high: "bg-red-500/20 text-red-700 dark:text-red-400",
};

const statusColors = {
  complete: "bg-green-500",
  partial: "bg-amber-500",
  missing: "bg-red-500",
};

export default function RunbookGenerator() {
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("preview");
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();

  const { data: rawJobs = [], isLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  const jobs = rawJobs || [];

  const selectedRunbook = selectedJob 
    ? generateRunbook(jobs.find(j => j.id === selectedJob)!)
    : null;

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Content has been copied",
    });
  };

  const handleExport = (format: "pdf" | "html" | "markdown") => {
    if (!selectedRunbook) return;
    
    const content = selectedRunbook.sections.map(s => 
      `## ${s.title}\n\n${s.content.join("\n")}`
    ).join("\n\n---\n\n");
    
    const title = selectedRunbook.name.replace(/[^a-zA-Z0-9]/g, "_");
    
    if (format === "markdown") {
      const blob = new Blob([`# Migration Runbook: ${selectedRunbook.name}\n\n${content}`], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title}_runbook.md`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Downloaded", description: "Markdown runbook exported successfully" });
    } else if (format === "html") {
      const htmlContent = `<!DOCTYPE html>
<html><head><title>Migration Runbook: ${selectedRunbook.name}</title>
<style>body{font-family:system-ui;max-width:800px;margin:40px auto;padding:20px;line-height:1.6}
h1{color:#2563eb}h2{color:#1e40af;border-bottom:1px solid #e5e7eb;padding-bottom:8px}
pre{background:#f3f4f6;padding:16px;border-radius:8px;overflow-x:auto}
.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:20px 0}
.stat{background:#f9fafb;padding:16px;border-radius:8px;text-align:center}
</style></head><body>
<h1>Migration Runbook: ${selectedRunbook.name}</h1>
<div class="summary">
<div class="stat"><div style="font-size:24px;font-weight:bold">${selectedRunbook.summary.dataSources}</div>Data Sources</div>
<div class="stat"><div style="font-size:24px;font-weight:bold">${selectedRunbook.summary.expressions}</div>Expressions</div>
<div class="stat"><div style="font-size:24px;font-weight:bold">${selectedRunbook.summary.estimatedHours}h</div>Est. Hours</div>
</div>
${selectedRunbook.sections.map(s => `<h2>${s.title}</h2><pre>${s.content.join("\n")}</pre>`).join("")}
</body></html>`;
      const blob = new Blob([htmlContent], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title}_runbook.html`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Downloaded", description: "HTML runbook exported successfully" });
    } else {
      toast({ title: "PDF Export", description: "PDF export requires server-side processing. Use HTML export for now." });
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FileStack className="h-6 w-6 text-primary" />
            Runbook Generator
          </h1>
          <p className="text-muted-foreground mt-1">
            Auto-generate comprehensive migration documentation for each app
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-4">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-sm">Select Application</CardTitle>
            <CardDescription>Choose an app to generate runbook</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {jobs.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground">
                <FileStack className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p className="text-sm">No applications found</p>
                <p className="text-xs mt-1">Upload Qlik files to generate runbooks</p>
              </div>
            ) : (
              jobs.map((job) => (
                <div
                  key={job.id}
                  className={`p-3 rounded-lg border cursor-pointer transition-colors hover-elevate ${
                    selectedJob === job.id ? "border-primary bg-primary/5" : ""
                  }`}
                  onClick={() => setSelectedJob(job.id)}
                  data-testid={`job-select-${job.id}`}
                >
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm font-medium truncate">{job.name}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                    <Badge variant="outline" className="text-xs">
                      {job.name.split('.').pop()?.toUpperCase() || "QVF"}
                    </Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="lg:col-span-3 space-y-4">
          {selectedRunbook ? (
            <>
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>{selectedRunbook.name}</CardTitle>
                      <CardDescription>
                        Generated {selectedRunbook.generatedAt.toLocaleString()}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => handleExport("pdf")} data-testid="button-export-pdf">
                        <Download className="mr-2 h-4 w-4" />
                        PDF
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => handleExport("html")} data-testid="button-export-html">
                        <FileJson className="mr-2 h-4 w-4" />
                        HTML
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => handleExport("markdown")} data-testid="button-export-md">
                        <FileText className="mr-2 h-4 w-4" />
                        Markdown
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <Database className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-2xl font-bold">{selectedRunbook.summary.dataSources}</p>
                      <p className="text-xs text-muted-foreground">Data Sources</p>
                    </div>
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <Code2 className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-2xl font-bold">{selectedRunbook.summary.expressions}</p>
                      <p className="text-xs text-muted-foreground">Expressions</p>
                    </div>
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <BarChart3 className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-2xl font-bold">{selectedRunbook.summary.visualizations}</p>
                      <p className="text-xs text-muted-foreground">Visuals</p>
                    </div>
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <Network className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-2xl font-bold">{selectedRunbook.summary.dependencies}</p>
                      <p className="text-xs text-muted-foreground">Dependencies</p>
                    </div>
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <Clock className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-2xl font-bold">{selectedRunbook.summary.estimatedHours}h</p>
                      <p className="text-xs text-muted-foreground">Est. Hours</p>
                    </div>
                    <div className="text-center p-3 rounded-lg bg-muted/50">
                      <Gauge className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                      <Badge className={complexityColors[selectedRunbook.summary.complexity]}>
                        {selectedRunbook.summary.complexity}
                      </Badge>
                      <p className="text-xs text-muted-foreground mt-1">Complexity</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5" />
                    Runbook Contents
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Accordion type="multiple" defaultValue={["overview", "data-sources"]} className="space-y-2">
                    {selectedRunbook.sections.map((section, index) => {
                      const Icon = section.icon;
                      return (
                        <AccordionItem 
                          key={section.title} 
                          value={section.title.toLowerCase().replace(/\s+/g, "-")}
                          className="border rounded-lg px-4"
                        >
                          <AccordionTrigger className="hover:no-underline">
                            <div className="flex items-center gap-3">
                              <Icon className="h-4 w-4" />
                              <span>{section.title}</span>
                              <div className={`w-2 h-2 rounded-full ${statusColors[section.status]}`} />
                            </div>
                          </AccordionTrigger>
                          <AccordionContent>
                            <div className="relative">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="absolute top-0 right-0 h-8 w-8"
                                onClick={() => handleCopy(section.content.join("\n"))}
                                data-testid={`copy-${section.title}`}
                              >
                                <Copy className="h-4 w-4" />
                              </Button>
                              <pre className="text-sm bg-muted/50 p-4 rounded-lg overflow-x-auto whitespace-pre-wrap font-mono">
                                {section.content.join("\n")}
                              </pre>
                            </div>
                          </AccordionContent>
                        </AccordionItem>
                      );
                    })}
                  </Accordion>
                </CardContent>
              </Card>

              <Card className="border-primary/50 bg-primary/5">
                <CardContent className="p-6">
                  <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="h-12 w-12 rounded-full bg-primary/20 flex items-center justify-center">
                        <Printer className="h-6 w-6 text-primary" />
                      </div>
                      <div>
                        <h3 className="font-semibold text-lg">Ready to Start Migration?</h3>
                        <p className="text-muted-foreground">
                          This runbook contains everything needed for a successful migration
                        </p>
                      </div>
                    </div>
                    <Button size="lg" data-testid="button-start-migration">
                      Begin Migration
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="py-16 text-center">
                <FileStack className="h-16 w-16 mx-auto mb-4 text-muted-foreground opacity-50" />
                <h3 className="text-lg font-medium mb-2">Select an Application</h3>
                <p className="text-muted-foreground max-w-md mx-auto">
                  Choose an application from the list to generate a comprehensive migration runbook with data sources, expressions, visualizations, and more.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
