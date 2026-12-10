import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { ExtensionInventoryResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  DialogDescription,
  DialogFooter,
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
import {
  Puzzle,
  Upload,
  Plus,
  Search,
  Download,
  BarChart3,
  Code2,
  Box,
  Server,
  Shield,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Clock,
  Layers,
  ExternalLink,
  FileJson,
  ArrowRight,
  Zap,
  Eye,
  Trash2,
  Copy,
  Store,
  Wrench,
  BookOpen,
  Key,
  Link2,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { exportToExcel } from "@/lib/exportUtils";
import { useToast } from "@/hooks/use-toast";

type ExtensionCategory = "visualization" | "mashup" | "widget" | "sse" | "security";
type ReplacementType = "native" | "appsource" | "custom" | "workaround";
type ComplexityLevel = "low" | "medium" | "high" | "critical";

interface Extension {
  id: string;
  name: string;
  version: string;
  category: ExtensionCategory;
  usageCount: number;
  complexity: ComplexityLevel;
  replacementType: ReplacementType;
  powerBiReplacement: string;
  migrationEffort: number;
  notes: string;
}

interface ReplacementMapping {
  qlikExtension: string;
  category: ExtensionCategory;
  powerBiEquivalent: string;
  replacementType: ReplacementType;
  notes: string;
  effort: number;
}

const COMMON_REPLACEMENTS: ReplacementMapping[] = [
  { qlikExtension: "qlik-visualization-bundle", category: "visualization", powerBiEquivalent: "Power BI Native Visuals", replacementType: "native", notes: "Bundle includes multiple chart types available natively in Power BI", effort: 4 },
  { qlikExtension: "qlik-dashboard-bundle", category: "visualization", powerBiEquivalent: "Power BI Native Visuals", replacementType: "native", notes: "Dashboard components map to native Power BI elements", effort: 4 },
  { qlikExtension: "qlik-embed", category: "mashup", powerBiEquivalent: "Power BI JavaScript API", replacementType: "native", notes: "Use powerbi-client library for embedding", effort: 16 },
  { qlikExtension: "Qlik Sense Mashup API", category: "mashup", powerBiEquivalent: "Power BI Embedded SDK", replacementType: "native", notes: "Complete API migration required", effort: 24 },
  { qlikExtension: "Capability APIs", category: "mashup", powerBiEquivalent: "Power BI REST API", replacementType: "native", notes: "REST-based alternative for programmatic access", effort: 20 },
  { qlikExtension: "qlik-word-cloud", category: "visualization", powerBiEquivalent: "Word Cloud (AppSource)", replacementType: "appsource", notes: "Multiple word cloud options available on AppSource", effort: 2 },
  { qlikExtension: "qlik-sankey", category: "visualization", powerBiEquivalent: "Sankey Chart (Power BI)", replacementType: "native", notes: "Native Sankey available in Power BI", effort: 2 },
  { qlikExtension: "qlik-radar-chart", category: "visualization", powerBiEquivalent: "Radar Chart (AppSource)", replacementType: "appsource", notes: "MAQ Software Radar Chart recommended", effort: 2 },
  { qlikExtension: "qlik-funnel", category: "visualization", powerBiEquivalent: "Funnel Chart (Native)", replacementType: "native", notes: "Native funnel chart available", effort: 1 },
  { qlikExtension: "qlik-treemap", category: "visualization", powerBiEquivalent: "Treemap (Native)", replacementType: "native", notes: "Native treemap visualization", effort: 1 },
  { qlikExtension: "qlik-heat-map", category: "visualization", powerBiEquivalent: "Matrix + Conditional Formatting", replacementType: "native", notes: "Use matrix with conditional formatting for heatmap effect", effort: 4 },
  { qlikExtension: "qlik-gauge", category: "visualization", powerBiEquivalent: "Gauge (Native)", replacementType: "native", notes: "Native gauge visual available", effort: 1 },
  { qlikExtension: "qlik-bullet-chart", category: "visualization", powerBiEquivalent: "Bullet Chart (AppSource)", replacementType: "appsource", notes: "OKViz Bullet Chart recommended", effort: 2 },
  { qlikExtension: "qlik-waterfall", category: "visualization", powerBiEquivalent: "Waterfall Chart (Native)", replacementType: "native", notes: "Native waterfall chart available", effort: 1 },
  { qlikExtension: "qlik-variance-chart", category: "visualization", powerBiEquivalent: "Variance Chart (AppSource)", replacementType: "appsource", notes: "ZoomCharts or custom visual", effort: 4 },
  { qlikExtension: "qlik-network-chart", category: "visualization", powerBiEquivalent: "Force-Directed Graph (AppSource)", replacementType: "appsource", notes: "Microsoft Force-Directed Graph", effort: 4 },
  { qlikExtension: "qlik-timeline", category: "visualization", powerBiEquivalent: "Timeline Storyteller (AppSource)", replacementType: "appsource", notes: "Microsoft Timeline Storyteller", effort: 4 },
  { qlikExtension: "qlik-calendar-heatmap", category: "visualization", powerBiEquivalent: "Calendar Visual (AppSource)", replacementType: "appsource", notes: "MAQ Software Calendar", effort: 4 },
  { qlikExtension: "qlik-kpi-tile", category: "visualization", powerBiEquivalent: "Card/KPI Visual (Native)", replacementType: "native", notes: "Native Card and KPI visuals", effort: 2 },
  { qlikExtension: "qlik-multi-kpi", category: "visualization", powerBiEquivalent: "Multi-row Card (Native)", replacementType: "native", notes: "Multi-row card or custom KPI visual", effort: 2 },
  { qlikExtension: "qlik-writeback", category: "widget", powerBiEquivalent: "Power Apps Visual", replacementType: "native", notes: "Use Power Apps for writeback scenarios", effort: 16 },
  { qlikExtension: "qlik-input-field", category: "widget", powerBiEquivalent: "What-If Parameters", replacementType: "native", notes: "What-if parameters or Power Apps", effort: 8 },
  { qlikExtension: "qlik-export-button", category: "widget", powerBiEquivalent: "Native Export Options", replacementType: "native", notes: "Built-in export functionality", effort: 1 },
  { qlikExtension: "qlik-navigator", category: "widget", powerBiEquivalent: "Page Navigator (Native)", replacementType: "native", notes: "Native page navigation buttons", effort: 2 },
  { qlikExtension: "qlik-video-player", category: "widget", powerBiEquivalent: "HTML Content Visual", replacementType: "appsource", notes: "Use HTML Content visual for embedding", effort: 4 },
  { qlikExtension: "ServerSideExtension (SSE)", category: "sse", powerBiEquivalent: "Python/R Visuals + Azure ML", replacementType: "custom", notes: "Complex migration - may need Azure Functions", effort: 40 },
  { qlikExtension: "Advanced Analytics Integration", category: "sse", powerBiEquivalent: "Azure Machine Learning", replacementType: "custom", notes: "Rebuild analytics in Azure ML", effort: 60 },
  { qlikExtension: "Python SSE Connector", category: "sse", powerBiEquivalent: "Python Visual / Dataflows", replacementType: "native", notes: "Python scripting available in Power BI Desktop", effort: 24 },
  { qlikExtension: "R SSE Connector", category: "sse", powerBiEquivalent: "R Visual (Native)", replacementType: "native", notes: "Native R visual support", effort: 16 },
  { qlikExtension: "Section Access", category: "security", powerBiEquivalent: "Row-Level Security (RLS)", replacementType: "native", notes: "Map to Power BI RLS roles", effort: 16 },
  { qlikExtension: "Dynamic Data Reduction", category: "security", powerBiEquivalent: "Dynamic RLS with DAX", replacementType: "native", notes: "Use USERPRINCIPALNAME() in DAX", effort: 12 },
  { qlikExtension: "ODAG (On-Demand App Generation)", category: "mashup", powerBiEquivalent: "Paginated Reports + Dataflows", replacementType: "workaround", notes: "No direct equivalent - consider architecture redesign", effort: 80 },
  { qlikExtension: "QlikView NPrinting", category: "widget", powerBiEquivalent: "Power BI Paginated Reports", replacementType: "native", notes: "Migrate to paginated reports and subscriptions", effort: 24 },
];

const generateMockExtensions = (): Extension[] => {
  const extensions: Extension[] = [
    { id: "1", name: "qlik-visualization-bundle", version: "3.2.1", category: "visualization", usageCount: 45, complexity: "low", replacementType: "native", powerBiReplacement: "Power BI Native Visuals", migrationEffort: 4, notes: "Standard bundle, direct mapping available" },
    { id: "2", name: "qlik-embed", version: "2.5.0", category: "mashup", usageCount: 12, complexity: "high", replacementType: "native", powerBiReplacement: "Power BI JavaScript API", migrationEffort: 16, notes: "Embedded analytics - requires SDK migration" },
    { id: "3", name: "custom-sankey-extension", version: "1.0.3", category: "visualization", usageCount: 8, complexity: "medium", replacementType: "native", powerBiReplacement: "Sankey Chart (Native)", migrationEffort: 4, notes: "Custom styling may need adjustment" },
    { id: "4", name: "sse-python-analytics", version: "2.1.0", category: "sse", usageCount: 3, complexity: "critical", replacementType: "custom", powerBiReplacement: "Azure Functions + Python Visual", migrationEffort: 40, notes: "Complex analytics - needs Azure integration" },
    { id: "5", name: "section-access-manager", version: "1.5.2", category: "security", usageCount: 28, complexity: "high", replacementType: "native", powerBiReplacement: "Row-Level Security (RLS)", migrationEffort: 16, notes: "Security mapping required" },
    { id: "6", name: "qlik-writeback-table", version: "3.0.0", category: "widget", usageCount: 5, complexity: "high", replacementType: "native", powerBiReplacement: "Power Apps Visual", migrationEffort: 16, notes: "Writeback via Power Apps integration" },
    { id: "7", name: "customer-portal-mashup", version: "4.2.1", category: "mashup", usageCount: 1, complexity: "critical", replacementType: "custom", powerBiReplacement: "Power BI Embedded + Custom Portal", migrationEffort: 80, notes: "Full portal migration required" },
    { id: "8", name: "qlik-word-cloud", version: "1.3.0", category: "visualization", usageCount: 15, complexity: "low", replacementType: "appsource", powerBiReplacement: "Word Cloud (AppSource)", migrationEffort: 2, notes: "Direct AppSource replacement" },
    { id: "9", name: "qlik-heat-map-plus", version: "2.0.1", category: "visualization", usageCount: 22, complexity: "medium", replacementType: "native", powerBiReplacement: "Matrix + Conditional Formatting", migrationEffort: 4, notes: "Use matrix visual with conditional formatting" },
    { id: "10", name: "r-analytics-sse", version: "1.8.0", category: "sse", usageCount: 7, complexity: "high", replacementType: "native", powerBiReplacement: "R Visual (Native)", migrationEffort: 16, notes: "R scripts need adaptation for Power BI" },
  ];
  return extensions;
};

export default function MashupExtensionInventory() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [extensions, setExtensions] = useState<Extension[]>(generateMockExtensions());
  const [inventoryStats, setInventoryStats] = useState<ExtensionInventoryResult | null>(null);

  const inventoryMutation = useMutation<ExtensionInventoryResult, Error, Extension[]>({
    mutationFn: async (exts) => {
      const res = await apiRequest("POST", "/api/analytics/extension-inventory", {
        extensions: exts.map((e) => ({
          id: e.id,
          name: e.name,
          category: e.category,
          usageCount: e.usageCount,
          complexity: e.complexity,
          replacementType: e.replacementType,
          migrationEffort: e.migrationEffort,
        })),
      });
      return (await res.json()) as ExtensionInventoryResult;
    },
    onSuccess: (data) => setInventoryStats(data),
  });

  useEffect(() => {
    inventoryMutation.mutate(extensions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extensions]);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterReplacement, setFilterReplacement] = useState<string>("all");
  const [jsonInput, setJsonInput] = useState("");
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newExtension, setNewExtension] = useState<Partial<Extension>>({
    name: "",
    version: "",
    category: "visualization",
    usageCount: 0,
    complexity: "medium",
    notes: "",
  });

  const filteredExtensions = extensions.filter(ext => {
    const matchesSearch = ext.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          ext.powerBiReplacement.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = filterCategory === "all" || ext.category === filterCategory;
    const matchesReplacement = filterReplacement === "all" || ext.replacementType === filterReplacement;
    return matchesSearch && matchesCategory && matchesReplacement;
  });

  const stats = {
    total: extensions.length,
    visualization: extensions.filter(e => e.category === "visualization").length,
    mashup: extensions.filter(e => e.category === "mashup").length,
    widget: extensions.filter(e => e.category === "widget").length,
    sse: extensions.filter(e => e.category === "sse").length,
    security: extensions.filter(e => e.category === "security").length,
    totalEffort: extensions.reduce((sum, e) => sum + e.migrationEffort, 0),
    nativeReplacements: extensions.filter(e => e.replacementType === "native").length,
    customRequired: extensions.filter(e => e.replacementType === "custom" || e.replacementType === "workaround").length,
  };

  const getCategoryIcon = (category: ExtensionCategory) => {
    switch (category) {
      case "visualization": return <BarChart3 className="h-4 w-4" />;
      case "mashup": return <Code2 className="h-4 w-4" />;
      case "widget": return <Box className="h-4 w-4" />;
      case "sse": return <Server className="h-4 w-4" />;
      case "security": return <Shield className="h-4 w-4" />;
    }
  };

  const getCategoryBadge = (category: ExtensionCategory) => {
    const colors: Record<ExtensionCategory, string> = {
      visualization: "bg-blue-500/10 text-blue-600 border-blue-500/20",
      mashup: "bg-purple-500/10 text-purple-600 border-purple-500/20",
      widget: "bg-green-500/10 text-green-600 border-green-500/20",
      sse: "bg-orange-500/10 text-orange-600 border-orange-500/20",
      security: "bg-red-500/10 text-red-600 border-red-500/20",
    };
    return <Badge variant="outline" className={colors[category]}>{category}</Badge>;
  };

  const getReplacementBadge = (type: ReplacementType) => {
    switch (type) {
      case "native": return <Badge className="bg-green-500/10 text-green-600 border-green-500/20"><CheckCircle className="h-3 w-3 mr-1" />Native</Badge>;
      case "appsource": return <Badge className="bg-blue-500/10 text-blue-600 border-blue-500/20"><Store className="h-3 w-3 mr-1" />AppSource</Badge>;
      case "custom": return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20"><Wrench className="h-3 w-3 mr-1" />Custom Dev</Badge>;
      case "workaround": return <Badge className="bg-red-500/10 text-red-600 border-red-500/20"><AlertTriangle className="h-3 w-3 mr-1" />Workaround</Badge>;
    }
  };

  const getComplexityBadge = (complexity: ComplexityLevel) => {
    switch (complexity) {
      case "low": return <Badge variant="outline" className="bg-green-500/10 text-green-600">Low</Badge>;
      case "medium": return <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600">Medium</Badge>;
      case "high": return <Badge variant="outline" className="bg-orange-500/10 text-orange-600">High</Badge>;
      case "critical": return <Badge variant="outline" className="bg-red-500/10 text-red-600">Critical</Badge>;
    }
  };

  const handleParseJson = () => {
    try {
      const parsed = JSON.parse(jsonInput) as Record<string, unknown>[] | Record<string, unknown>;
      const rawExtensions = Array.isArray(parsed) ? parsed : [parsed];
      const processedExtensions = rawExtensions.map((ext, idx) => ({
        id: `imported-${Date.now()}-${idx}`,
        name: (ext.name as string) || (ext.id as string) || "Unknown Extension",
        version: (ext.version as string) || "1.0.0",
        category: ((ext.type as string) || (ext.category as string) || "visualization") as ExtensionCategory,
        usageCount: (ext.usageCount as number) || (ext.usage as number) || 1,
        complexity: "medium" as ComplexityLevel,
        replacementType: "custom" as ReplacementType,
        powerBiReplacement: "Assessment Required",
        migrationEffort: 8,
        notes: (ext.description as string) || "",
      }));
      setExtensions(prev => [...prev, ...processedExtensions]);
      setJsonInput("");
      toast({
        title: "Extensions Imported",
        description: `Successfully imported ${processedExtensions.length} extension(s).`,
      });
    } catch {
      toast({
        title: "Parse Error",
        description: "Invalid JSON format. Please check your input.",
        variant: "destructive",
      });
    }
  };

  const handleAddExtension = () => {
    const mapping = COMMON_REPLACEMENTS.find(m => 
      m.qlikExtension.toLowerCase() === newExtension.name?.toLowerCase()
    );
    
    const extension: Extension = {
      id: `manual-${Date.now()}`,
      name: newExtension.name || "New Extension",
      version: newExtension.version || "1.0.0",
      category: newExtension.category as ExtensionCategory || "visualization",
      usageCount: newExtension.usageCount || 1,
      complexity: newExtension.complexity as ComplexityLevel || "medium",
      replacementType: mapping?.replacementType || "custom",
      powerBiReplacement: mapping?.powerBiEquivalent || "Assessment Required",
      migrationEffort: mapping?.effort || 8,
      notes: mapping?.notes || newExtension.notes || "",
    };
    
    setExtensions(prev => [...prev, extension]);
    setNewExtension({ name: "", version: "", category: "visualization", usageCount: 0, complexity: "medium", notes: "" });
    setAddDialogOpen(false);
    toast({
      title: "Extension Added",
      description: `${extension.name} has been added to the inventory.`,
    });
  };

  const handleDeleteExtension = (id: string) => {
    setExtensions(prev => prev.filter(e => e.id !== id));
    toast({
      title: "Extension Removed",
      description: "Extension has been removed from the inventory.",
    });
  };

  const handleExport = () => {
    exportToExcel({
      title: "Extension Inventory",
      headers: ["Name", "Version", "Category", "Usage Count", "Complexity", "Replacement Type", "Power BI Replacement", "Effort (hrs)", "Notes"],
      rows: extensions.map(e => [
        e.name,
        e.version,
        e.category,
        e.usageCount,
        e.complexity,
        e.replacementType,
        e.powerBiReplacement,
        e.migrationEffort,
        e.notes,
      ]),
      summaryData: [
        { label: "Total Extensions", value: stats.total },
        { label: "Total Migration Effort", value: `${stats.totalEffort} hours` },
        { label: "Native Replacements", value: stats.nativeReplacements },
        { label: "Custom Development Required", value: stats.customRequired },
      ],
    });
    toast({
      title: "Export Complete",
      description: "Inventory exported to Excel successfully.",
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Puzzle className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Mashup & Extension Inventory</h1>
        </div>
        <p className="text-muted-foreground">
          Scan and inventory Qlik extensions and mashups with Power BI replacement suggestions
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              Total Extensions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-extensions">{stats.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-blue-500" />
              Visualizations
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-visualization-count">{stats.visualization}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Code2 className="h-4 w-4 text-purple-500" />
              Mashups
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-mashup-count">{stats.mashup}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <CheckCircle className="h-4 w-4 text-green-500" />
              Native Replacements
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-native-count">{stats.nativeReplacements}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Clock className="h-4 w-4 text-orange-500" />
              Total Effort
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-effort">{stats.totalEffort}h</div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="inventory" className="space-y-4">
        <TabsList>
          <TabsTrigger value="inventory" data-testid="tab-inventory">Extension Inventory</TabsTrigger>
          <TabsTrigger value="input" data-testid="tab-input">Add Extensions</TabsTrigger>
          <TabsTrigger value="replacements" data-testid="tab-replacements">Replacement Database</TabsTrigger>
          <TabsTrigger value="guide" data-testid="tab-guide">Mashup Migration Guide</TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <CardTitle>Inventoried Extensions</CardTitle>
                  <CardDescription>
                    {filteredExtensions.length} of {extensions.length} extensions shown
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search extensions..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="pl-8 w-[200px]"
                      data-testid="input-search-extensions"
                    />
                  </div>
                  <Select value={filterCategory} onValueChange={setFilterCategory}>
                    <SelectTrigger className="w-[150px]" data-testid="select-filter-category">
                      <SelectValue placeholder="Category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Categories</SelectItem>
                      <SelectItem value="visualization">Visualization</SelectItem>
                      <SelectItem value="mashup">Mashup</SelectItem>
                      <SelectItem value="widget">Widget</SelectItem>
                      <SelectItem value="sse">SSE/AAI</SelectItem>
                      <SelectItem value="security">Security</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={filterReplacement} onValueChange={setFilterReplacement}>
                    <SelectTrigger className="w-[150px]" data-testid="select-filter-replacement">
                      <SelectValue placeholder="Replacement" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      <SelectItem value="native">Native</SelectItem>
                      <SelectItem value="appsource">AppSource</SelectItem>
                      <SelectItem value="custom">Custom Dev</SelectItem>
                      <SelectItem value="workaround">Workaround</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button variant="outline" onClick={handleExport} data-testid="button-export">
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {extensions.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Puzzle className="h-12 w-12 text-muted-foreground mb-4" />
                  <h3 className="text-lg font-medium mb-2">No Extensions Inventoried</h3>
                  <p className="text-muted-foreground max-w-md mb-4">
                    Add extensions manually or import from a manifest file to start building your inventory.
                  </p>
                  <Button onClick={() => setAddDialogOpen(true)} data-testid="button-add-first">
                    <Plus className="h-4 w-4 mr-2" />
                    Add Extension
                  </Button>
                </div>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Extension</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Usage</TableHead>
                        <TableHead>Complexity</TableHead>
                        <TableHead>Replacement</TableHead>
                        <TableHead>Power BI Equivalent</TableHead>
                        <TableHead>Effort</TableHead>
                        <TableHead className="w-[50px]"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredExtensions.map((ext) => (
                        <TableRow key={ext.id} data-testid={`row-extension-${ext.id}`}>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-medium">{ext.name}</span>
                              <span className="text-xs text-muted-foreground">v{ext.version}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              {getCategoryIcon(ext.category)}
                              {getCategoryBadge(ext.category)}
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="font-medium">{ext.usageCount}</span>
                            <span className="text-xs text-muted-foreground ml-1">apps</span>
                          </TableCell>
                          <TableCell>{getComplexityBadge(ext.complexity)}</TableCell>
                          <TableCell>{getReplacementBadge(ext.replacementType)}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <ArrowRight className="h-3 w-3 text-muted-foreground" />
                              <span className="text-sm">{ext.powerBiReplacement}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary">{ext.migrationEffort}h</Badge>
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteExtension(ext.id)}
                              data-testid={`button-delete-${ext.id}`}
                            >
                              <Trash2 className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {extensions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Zap className="h-5 w-5" />
                  Migration Effort Summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-4">
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Native Replacements</span>
                      <span className="font-medium">{stats.nativeReplacements}</span>
                    </div>
                    <Progress value={(stats.nativeReplacements / stats.total) * 100} className="h-2 bg-green-100" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>AppSource Available</span>
                      <span className="font-medium">{extensions.filter(e => e.replacementType === "appsource").length}</span>
                    </div>
                    <Progress value={(extensions.filter(e => e.replacementType === "appsource").length / stats.total) * 100} className="h-2 bg-blue-100" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Custom Development</span>
                      <span className="font-medium">{extensions.filter(e => e.replacementType === "custom").length}</span>
                    </div>
                    <Progress value={(extensions.filter(e => e.replacementType === "custom").length / stats.total) * 100} className="h-2 bg-yellow-100" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Workarounds Needed</span>
                      <span className="font-medium">{extensions.filter(e => e.replacementType === "workaround").length}</span>
                    </div>
                    <Progress value={(extensions.filter(e => e.replacementType === "workaround").length / stats.total) * 100} className="h-2 bg-red-100" />
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="input" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Upload className="h-5 w-5" />
                  Import from Manifest/JSON
                </CardTitle>
                <CardDescription>
                  Paste extension manifest JSON to bulk import extensions
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Textarea
                  placeholder={`Paste JSON here, e.g.:
[
  {
    "name": "my-extension",
    "version": "1.0.0",
    "type": "visualization",
    "usageCount": 5
  }
]`}
                  value={jsonInput}
                  onChange={(e) => setJsonInput(e.target.value)}
                  className="min-h-[200px] font-mono text-sm"
                  data-testid="textarea-json-input"
                />
                <Button onClick={handleParseJson} disabled={!jsonInput.trim()} data-testid="button-parse-json">
                  <FileJson className="h-4 w-4 mr-2" />
                  Parse & Import
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Plus className="h-5 w-5" />
                  Manual Entry
                </CardTitle>
                <CardDescription>
                  Add extensions manually one at a time
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4">
                  <div className="grid gap-2">
                    <Label>Extension Name</Label>
                    <Input
                      placeholder="e.g., qlik-word-cloud"
                      value={newExtension.name || ""}
                      onChange={(e) => setNewExtension(prev => ({ ...prev, name: e.target.value }))}
                      data-testid="input-extension-name"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label>Version</Label>
                      <Input
                        placeholder="e.g., 1.0.0"
                        value={newExtension.version || ""}
                        onChange={(e) => setNewExtension(prev => ({ ...prev, version: e.target.value }))}
                        data-testid="input-extension-version"
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label>Usage Count</Label>
                      <Input
                        type="number"
                        placeholder="0"
                        value={newExtension.usageCount || ""}
                        onChange={(e) => setNewExtension(prev => ({ ...prev, usageCount: parseInt(e.target.value) || 0 }))}
                        data-testid="input-usage-count"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label>Category</Label>
                      <Select
                        value={newExtension.category || "visualization"}
                        onValueChange={(v) => setNewExtension(prev => ({ ...prev, category: v as ExtensionCategory }))}
                      >
                        <SelectTrigger data-testid="select-new-category">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="visualization">Visualization</SelectItem>
                          <SelectItem value="mashup">Mashup</SelectItem>
                          <SelectItem value="widget">Widget</SelectItem>
                          <SelectItem value="sse">SSE/AAI</SelectItem>
                          <SelectItem value="security">Security</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-2">
                      <Label>Complexity</Label>
                      <Select
                        value={newExtension.complexity || "medium"}
                        onValueChange={(v) => setNewExtension(prev => ({ ...prev, complexity: v as ComplexityLevel }))}
                      >
                        <SelectTrigger data-testid="select-new-complexity">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="low">Low</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                          <SelectItem value="critical">Critical</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid gap-2">
                    <Label>Notes</Label>
                    <Input
                      placeholder="Additional notes..."
                      value={newExtension.notes || ""}
                      onChange={(e) => setNewExtension(prev => ({ ...prev, notes: e.target.value }))}
                      data-testid="input-notes"
                    />
                  </div>
                </div>
                <Button onClick={handleAddExtension} disabled={!newExtension.name?.trim()} data-testid="button-add-extension">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Extension
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="replacements" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5" />
                Common Qlik to Power BI Extension Mappings
              </CardTitle>
              <CardDescription>
                Reference database of {COMMON_REPLACEMENTS.length} known extension replacements
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Qlik Extension</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Power BI Equivalent</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Effort</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {COMMON_REPLACEMENTS.map((mapping, idx) => (
                      <TableRow key={idx} data-testid={`row-mapping-${idx}`}>
                        <TableCell className="font-medium">{mapping.qlikExtension}</TableCell>
                        <TableCell>{getCategoryBadge(mapping.category)}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <ArrowRight className="h-3 w-3 text-muted-foreground" />
                            {mapping.powerBiEquivalent}
                          </div>
                        </TableCell>
                        <TableCell>{getReplacementBadge(mapping.replacementType)}</TableCell>
                        <TableCell><Badge variant="secondary">{mapping.effort}h</Badge></TableCell>
                        <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{mapping.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="guide" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                Mashup Migration Guide
              </CardTitle>
              <CardDescription>
                Complete guide for migrating Qlik mashups to Power BI Embedded
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full">
                <AccordionItem value="api-comparison">
                  <AccordionTrigger data-testid="accordion-api-comparison">
                    <div className="flex items-center gap-2">
                      <Code2 className="h-4 w-4" />
                      Qlik Mashup API → Power BI JavaScript API
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="p-4 rounded-lg border bg-muted/50">
                        <h4 className="font-medium mb-2 text-orange-600">Qlik Mashup API</h4>
                        <pre className="text-xs overflow-x-auto bg-background p-3 rounded">
{`// Qlik Mashup
require.config({
  baseUrl: "/resources"
});

require(["js/qlik"], function(qlik) {
  var app = qlik.openApp('app-id');
  app.getObject('chart1', 'object-id');
  
  app.field('Region').selectValues([
    { qText: 'North' }
  ]);
});`}
                        </pre>
                      </div>
                      <div className="p-4 rounded-lg border bg-muted/50">
                        <h4 className="font-medium mb-2 text-blue-600">Power BI JavaScript API</h4>
                        <pre className="text-xs overflow-x-auto bg-background p-3 rounded">
{`// Power BI Embedded
import { Report } from 'powerbi-client';

const embedConfig = {
  type: 'report',
  id: 'report-id',
  embedUrl: 'https://app.powerbi.com/...',
  accessToken: token,
  tokenType: models.TokenType.Embed
};

const report = powerbi.embed(container, embedConfig);

// Apply filter
const filter = {
  $schema: "http://powerbi.com/...",
  target: { table: "Geography", column: "Region" },
  values: ["North"]
};
report.setFilters([filter]);`}
                        </pre>
                      </div>
                    </div>
                    <div className="bg-blue-50 dark:bg-blue-950/30 p-4 rounded-lg border border-blue-200 dark:border-blue-800">
                      <h4 className="font-medium text-blue-700 dark:text-blue-400 mb-2">Key Differences</h4>
                      <ul className="text-sm space-y-1 text-blue-600 dark:text-blue-300">
                        <li>• Power BI uses token-based authentication vs Qlik's ticket/header auth</li>
                        <li>• Filters use a declarative JSON schema vs Qlik's method calls</li>
                        <li>• Power BI requires explicit embed configuration object</li>
                        <li>• Event handling uses standard Promise/async patterns</li>
                      </ul>
                    </div>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="authentication">
                  <AccordionTrigger data-testid="accordion-authentication">
                    <div className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      Authentication Differences
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Aspect</TableHead>
                          <TableHead>Qlik Sense</TableHead>
                          <TableHead>Power BI Embedded</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell className="font-medium">Authentication Method</TableCell>
                          <TableCell>Ticket API, Header Auth, JWT, SAML</TableCell>
                          <TableCell>Azure AD OAuth 2.0, Embed Tokens</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Token Type</TableCell>
                          <TableCell>Session-based tickets</TableCell>
                          <TableCell>JWT-based embed tokens</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Token Lifetime</TableCell>
                          <TableCell>Configurable (default 15 min)</TableCell>
                          <TableCell>1 hour (max 24 hours)</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">User Context</TableCell>
                          <TableCell>User directory integration</TableCell>
                          <TableCell>Effective identity in token</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">RLS Enforcement</TableCell>
                          <TableCell>Section Access</TableCell>
                          <TableCell>Roles + DAX filters</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                    <div className="bg-yellow-50 dark:bg-yellow-950/30 p-4 rounded-lg border border-yellow-200 dark:border-yellow-800">
                      <h4 className="font-medium text-yellow-700 dark:text-yellow-400 mb-2">Migration Consideration</h4>
                      <p className="text-sm text-yellow-600 dark:text-yellow-300">
                        Power BI Embedded requires Azure AD app registration. Plan for implementing token generation service 
                        on your backend. Consider using Power BI Embedded capacity for production workloads.
                      </p>
                    </div>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="embedding-patterns">
                  <AccordionTrigger data-testid="accordion-embedding-patterns">
                    <div className="flex items-center gap-2">
                      <Link2 className="h-4 w-4" />
                      Embedding Patterns
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <div className="grid gap-4">
                      <div className="p-4 rounded-lg border">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Badge>Pattern 1</Badge>
                          Full Report Embedding
                        </h4>
                        <p className="text-sm text-muted-foreground mb-2">
                          Embed entire Power BI report with full interactivity
                        </p>
                        <div className="grid md:grid-cols-2 gap-4">
                          <div>
                            <span className="text-xs text-muted-foreground">Qlik Equivalent:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">qlik.openApp() + getObject()</code>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Power BI:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">powerbi.embed(container, reportConfig)</code>
                          </div>
                        </div>
                      </div>
                      <div className="p-4 rounded-lg border">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Badge>Pattern 2</Badge>
                          Single Visual Embedding
                        </h4>
                        <p className="text-sm text-muted-foreground mb-2">
                          Embed individual visuals for custom layouts
                        </p>
                        <div className="grid md:grid-cols-2 gap-4">
                          <div>
                            <span className="text-xs text-muted-foreground">Qlik Equivalent:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">app.getObject('div', 'vizId')</code>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Power BI:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">report.getVisualByName() + render()</code>
                          </div>
                        </div>
                      </div>
                      <div className="p-4 rounded-lg border">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Badge>Pattern 3</Badge>
                          Dashboard Tiles
                        </h4>
                        <p className="text-sm text-muted-foreground mb-2">
                          Embed pinned tiles from dashboards
                        </p>
                        <div className="grid md:grid-cols-2 gap-4">
                          <div>
                            <span className="text-xs text-muted-foreground">Qlik Equivalent:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">Snapshot or Bookmark object</code>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Power BI:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">powerbi.embed(container, tileConfig)</code>
                          </div>
                        </div>
                      </div>
                      <div className="p-4 rounded-lg border">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Badge>Pattern 4</Badge>
                          Q&A Embedding
                        </h4>
                        <p className="text-sm text-muted-foreground mb-2">
                          Natural language query interface
                        </p>
                        <div className="grid md:grid-cols-2 gap-4">
                          <div>
                            <span className="text-xs text-muted-foreground">Qlik Equivalent:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">Insight Advisor API</code>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">Power BI:</span>
                            <code className="block text-xs mt-1 p-2 bg-muted rounded">powerbi.embed(container, qnaConfig)</code>
                          </div>
                        </div>
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="event-handling">
                  <AccordionTrigger data-testid="accordion-event-handling">
                    <div className="flex items-center gap-2">
                      <Zap className="h-4 w-4" />
                      Event Handling & Interactivity
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Event Type</TableHead>
                          <TableHead>Qlik API</TableHead>
                          <TableHead>Power BI API</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell className="font-medium">Selection Change</TableCell>
                          <TableCell><code className="text-xs">app.on('selections', callback)</code></TableCell>
                          <TableCell><code className="text-xs">report.on('dataSelected', handler)</code></TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Page Change</TableCell>
                          <TableCell><code className="text-xs">app.on('navigation', callback)</code></TableCell>
                          <TableCell><code className="text-xs">report.on('pageChanged', handler)</code></TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Render Complete</TableCell>
                          <TableCell><code className="text-xs">vis.on('rendered', callback)</code></TableCell>
                          <TableCell><code className="text-xs">report.on('rendered', handler)</code></TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Error Handling</TableCell>
                          <TableCell><code className="text-xs">app.on('error', callback)</code></TableCell>
                          <TableCell><code className="text-xs">report.on('error', handler)</code></TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Data Refresh</TableCell>
                          <TableCell><code className="text-xs">app.doReload()</code></TableCell>
                          <TableCell><code className="text-xs">report.refresh()</code></TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="migration-checklist">
                  <AccordionTrigger data-testid="accordion-migration-checklist">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="h-4 w-4" />
                      Migration Checklist
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-4">
                      <div className="grid gap-2">
                        <h4 className="font-medium">Pre-Migration</h4>
                        <div className="space-y-2 ml-4">
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-inventory" />
                            Inventory all mashup pages and embedded objects
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-azure" />
                            Set up Azure AD app registration
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-capacity" />
                            Provision Power BI Embedded capacity
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-workspace" />
                            Create Power BI workspace for embedded content
                          </label>
                        </div>
                      </div>
                      <div className="grid gap-2">
                        <h4 className="font-medium">Development</h4>
                        <div className="space-y-2 ml-4">
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-sdk" />
                            Install powerbi-client SDK
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-token" />
                            Implement token generation service
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-rls" />
                            Configure Row-Level Security
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-events" />
                            Migrate event handlers
                          </label>
                        </div>
                      </div>
                      <div className="grid gap-2">
                        <h4 className="font-medium">Testing & Deployment</h4>
                        <div className="space-y-2 ml-4">
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-test" />
                            Test token refresh flow
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-performance" />
                            Validate rendering performance
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-mobile" />
                            Test mobile responsiveness
                          </label>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="rounded" data-testid="check-monitor" />
                            Set up capacity monitoring
                          </label>
                        </div>
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Extension</DialogTitle>
            <DialogDescription>
              Add a new extension to the inventory
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label>Extension Name</Label>
              <Input
                placeholder="e.g., qlik-word-cloud"
                value={newExtension.name || ""}
                onChange={(e) => setNewExtension(prev => ({ ...prev, name: e.target.value }))}
                data-testid="dialog-input-name"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Version</Label>
                <Input
                  placeholder="1.0.0"
                  value={newExtension.version || ""}
                  onChange={(e) => setNewExtension(prev => ({ ...prev, version: e.target.value }))}
                  data-testid="dialog-input-version"
                />
              </div>
              <div className="grid gap-2">
                <Label>Category</Label>
                <Select
                  value={newExtension.category || "visualization"}
                  onValueChange={(v) => setNewExtension(prev => ({ ...prev, category: v as ExtensionCategory }))}
                >
                  <SelectTrigger data-testid="dialog-select-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="visualization">Visualization</SelectItem>
                    <SelectItem value="mashup">Mashup</SelectItem>
                    <SelectItem value="widget">Widget</SelectItem>
                    <SelectItem value="sse">SSE/AAI</SelectItem>
                    <SelectItem value="security">Security</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDialogOpen(false)} data-testid="dialog-button-cancel">
              Cancel
            </Button>
            <Button onClick={handleAddExtension} data-testid="dialog-button-add">
              Add Extension
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
