import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { ExtensionMapResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Puzzle,
  Search,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Star,
  Download,
  BarChart3,
  PieChart,
  LineChart,
  Map,
  Table,
  Gauge,
  Calendar,
  GitBranch,
  Layers,
  Filter,
  TrendingUp,
  Box,
  Grid3X3,
  Sparkles
} from "lucide-react";

interface QlikExtension {
  id: string;
  name: string;
  category: string;
  usage: number;
  powerBiAlternatives: PowerBiVisual[];
  migrationComplexity: "easy" | "medium" | "hard";
  notes: string;
}

interface PowerBiVisual {
  name: string;
  vendor: string;
  type: "native" | "appsource" | "custom";
  matchScore: number;
  url?: string;
  features: string[];
  limitations?: string[];
}

const qlikExtensions: QlikExtension[] = [
  {
    id: "ext-1",
    name: "Qlik Sense Sankey Chart",
    category: "Flow Visualization",
    usage: 15,
    migrationComplexity: "easy",
    notes: "Native Power BI Sankey available",
    powerBiAlternatives: [
      {
        name: "Sankey Chart",
        vendor: "Microsoft",
        type: "native",
        matchScore: 95,
        features: ["Multi-level flows", "Custom colors", "Tooltips"],
        url: "https://appsource.microsoft.com/en-us/product/power-bi-visuals/WA104380777"
      },
      {
        name: "Sankey Diagram",
        vendor: "xViz",
        type: "appsource",
        matchScore: 98,
        features: ["Advanced formatting", "Conditional colors", "Data labels"],
        url: "https://xviz.com/visuals/sankey-diagram/"
      }
    ]
  },
  {
    id: "ext-2",
    name: "Qlik Sense Word Cloud",
    category: "Text Visualization",
    usage: 8,
    migrationComplexity: "easy",
    notes: "Multiple alternatives available",
    powerBiAlternatives: [
      {
        name: "Word Cloud",
        vendor: "Microsoft",
        type: "native",
        matchScore: 90,
        features: ["Custom shapes", "Color by value", "Rotation options"],
        url: "https://appsource.microsoft.com/en-us/product/power-bi-visuals/WA104380752"
      }
    ]
  },
  {
    id: "ext-3",
    name: "Qlik GeoAnalytics",
    category: "Mapping",
    usage: 22,
    migrationComplexity: "medium",
    notes: "Azure Maps integration recommended for enterprise",
    powerBiAlternatives: [
      {
        name: "Azure Maps Visual",
        vendor: "Microsoft",
        type: "native",
        matchScore: 85,
        features: ["Custom tiles", "Heat maps", "Bubble layers"],
        limitations: ["Requires Azure Maps subscription for advanced features"]
      },
      {
        name: "Icon Map",
        vendor: "Inforiver",
        type: "appsource",
        matchScore: 92,
        features: ["Custom icons", "Drill-down", "Clustering"],
        url: "https://inforiver.com"
      },
      {
        name: "Mapbox Visual",
        vendor: "Mapbox",
        type: "custom",
        matchScore: 95,
        features: ["Custom styles", "3D maps", "Real-time data"],
        url: "https://www.mapbox.com/power-bi"
      }
    ]
  },
  {
    id: "ext-4",
    name: "Qlik Sense Treemap",
    category: "Hierarchical",
    usage: 12,
    migrationComplexity: "easy",
    notes: "Native treemap with similar functionality",
    powerBiAlternatives: [
      {
        name: "Treemap",
        vendor: "Microsoft",
        type: "native",
        matchScore: 98,
        features: ["Drill-down", "Conditional formatting", "Tooltips"]
      }
    ]
  },
  {
    id: "ext-5",
    name: "Vizlib Writeback Table",
    category: "Data Entry",
    usage: 18,
    migrationComplexity: "hard",
    notes: "Inforiver provides closest match for writeback scenarios",
    powerBiAlternatives: [
      {
        name: "Inforiver Enterprise",
        vendor: "Inforiver",
        type: "appsource",
        matchScore: 95,
        features: ["Writeback to SQL", "Comments", "Approval workflows", "Excel export"],
        url: "https://inforiver.com/enterprise"
      },
      {
        name: "Acterys Planning",
        vendor: "Acterys",
        type: "appsource",
        matchScore: 88,
        features: ["Budgeting", "Forecasting", "Scenario planning"],
        url: "https://acterys.com"
      }
    ]
  },
  {
    id: "ext-6",
    name: "Vizlib KPI Designer",
    category: "KPI",
    usage: 25,
    migrationComplexity: "easy",
    notes: "Multiple KPI card options available",
    powerBiAlternatives: [
      {
        name: "Card (new)",
        vendor: "Microsoft",
        type: "native",
        matchScore: 85,
        features: ["Callout value", "Reference labels", "Conditional formatting"]
      },
      {
        name: "KPI Visual",
        vendor: "xViz",
        type: "appsource",
        matchScore: 95,
        features: ["Sparklines", "Trend indicators", "Conditional icons"],
        url: "https://xviz.com/visuals/advanced-kpi/"
      },
      {
        name: "Card with States",
        vendor: "Inforiver",
        type: "appsource",
        matchScore: 92,
        features: ["Dynamic formatting", "Templates", "Variance analysis"]
      }
    ]
  },
  {
    id: "ext-7",
    name: "Qlik Sense Bullet Chart",
    category: "Comparative",
    usage: 10,
    migrationComplexity: "easy",
    notes: "Native and enhanced options available",
    powerBiAlternatives: [
      {
        name: "Bullet Chart",
        vendor: "Microsoft",
        type: "native",
        matchScore: 90,
        features: ["Target values", "Qualitative ranges", "Orientation options"]
      },
      {
        name: "Bullet Chart by OKViz",
        vendor: "OKViz",
        type: "appsource",
        matchScore: 95,
        features: ["Multiple targets", "Conditional colors", "Data labels"],
        url: "https://okviz.com/bullet-chart/"
      }
    ]
  },
  {
    id: "ext-8",
    name: "Vizlib Finance Report",
    category: "Financial",
    usage: 14,
    migrationComplexity: "medium",
    notes: "Inforiver Matrix best for financial reporting",
    powerBiAlternatives: [
      {
        name: "Inforiver Matrix",
        vendor: "Inforiver",
        type: "appsource",
        matchScore: 98,
        features: ["Financial statements", "Row-level calcs", "Subtotals", "Formatting"],
        url: "https://inforiver.com/matrix"
      },
      {
        name: "Matrix Visual",
        vendor: "Microsoft",
        type: "native",
        matchScore: 75,
        features: ["Row/column headers", "Subtotals", "Conditional formatting"],
        limitations: ["Limited financial formatting options"]
      }
    ]
  },
  {
    id: "ext-9",
    name: "Qlik Sense Gauge",
    category: "Metrics",
    usage: 20,
    migrationComplexity: "easy",
    notes: "Native gauge with similar functionality",
    powerBiAlternatives: [
      {
        name: "Gauge",
        vendor: "Microsoft",
        type: "native",
        matchScore: 90,
        features: ["Min/max/target", "Conditional colors", "Data labels"]
      },
      {
        name: "Advanced Gauge",
        vendor: "xViz",
        type: "appsource",
        matchScore: 95,
        features: ["Multiple needles", "Gradient fills", "Custom ranges"],
        url: "https://xviz.com/visuals/advanced-gauge/"
      }
    ]
  },
  {
    id: "ext-10",
    name: "Vizlib Gantt Chart",
    category: "Project Management",
    usage: 6,
    migrationComplexity: "medium",
    notes: "Several Gantt options in AppSource",
    powerBiAlternatives: [
      {
        name: "Gantt Chart",
        vendor: "Microsoft",
        type: "native",
        matchScore: 80,
        features: ["Task bars", "Milestones", "Resource assignment"]
      },
      {
        name: "xViz Gantt",
        vendor: "xViz",
        type: "appsource",
        matchScore: 92,
        features: ["Dependencies", "Critical path", "Resource leveling"],
        url: "https://xviz.com/visuals/gantt-chart/"
      }
    ]
  }
];

export default function ExtensionVisualMapper() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("mapping");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [serverResult, setServerResult] = useState<ExtensionMapResult | null>(null);

  const mapMutation = useMutation<ExtensionMapResult, Error, string[]>({
    mutationFn: async (extensionNames) => {
      const res = await apiRequest("POST", "/api/analytics/extension-map", { extensionNames });
      return res.json();
    },
    onSuccess: (data) => setServerResult(data),
  });

  useEffect(() => {
    mapMutation.mutate(qlikExtensions.map((e) => e.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usageByName = new globalThis.Map<string, number>(qlikExtensions.map((e) => [e.name, e.usage]));
  const serverExtensions: QlikExtension[] = serverResult
    ? serverResult.mappings.map((m, idx) => ({
        id: `srv-${idx}`,
        name: m.qlikName,
        category: m.category ?? "Uncategorized",
        usage: usageByName.get(m.qlikName) ?? 0,
        migrationComplexity: m.migrationComplexity,
        notes: m.notes,
        powerBiAlternatives: m.alternatives.map((a) => ({
          name: a.name,
          vendor: a.vendor,
          type: a.type,
          matchScore: a.matchScore,
          features: a.features,
          limitations: a.limitations,
          url: a.url,
        })),
      }))
    : qlikExtensions;

  const categories = Array.from(new Set(serverExtensions.map((e) => e.category)));

  const filteredExtensions = serverExtensions.filter((ext) => {
    const matchesSearch = ext.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === "all" || ext.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  const totalUsage = serverExtensions.reduce((sum, e) => sum + e.usage, 0);
  const easyMigrations = serverResult
    ? serverResult.summary.easyCount
    : serverExtensions.filter((e) => e.migrationComplexity === "easy").length;
  const avgMatchScore = serverResult
    ? serverResult.summary.avgMatchScore
    : Math.round(
        serverExtensions.reduce(
          (sum, e) => sum + (e.powerBiAlternatives.length ? Math.max(...e.powerBiAlternatives.map((a) => a.matchScore)) : 0),
          0,
        ) / Math.max(1, serverExtensions.length),
      );

  const getComplexityBadge = (complexity: "easy" | "medium" | "hard") => {
    switch (complexity) {
      case "easy":
        return <Badge className="bg-green-500/10 text-green-500">Easy</Badge>;
      case "medium":
        return <Badge className="bg-amber-500/10 text-amber-500">Medium</Badge>;
      case "hard":
        return <Badge className="bg-red-500/10 text-red-500">Complex</Badge>;
    }
  };

  const getTypeBadge = (type: "native" | "appsource" | "custom") => {
    switch (type) {
      case "native":
        return <Badge variant="outline" className="text-blue-600">Native</Badge>;
      case "appsource":
        return <Badge variant="outline" className="text-violet-600">AppSource</Badge>;
      case "custom":
        return <Badge variant="outline" className="text-orange-600">Custom</Badge>;
    }
  };

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-cyan-500/10">
                <Puzzle className="h-6 w-6 text-cyan-500" />
              </div>
              <h1 className="text-2xl font-bold">Extension to Custom Visual Mapper</h1>
              <Badge className="bg-cyan-500/10 text-cyan-500">
                Automation
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Map Qlik Sense extensions to equivalent Power BI custom visuals with compatibility scoring
            </p>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10">
                  <Puzzle className="h-5 w-5 text-violet-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{qlikExtensions.length}</p>
                  <p className="text-sm text-muted-foreground">Extensions Found</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-500/10">
                  <TrendingUp className="h-5 w-5 text-blue-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{totalUsage}</p>
                  <p className="text-sm text-muted-foreground">Total Usages</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-green-500/10">
                  <CheckCircle2 className="h-5 w-5 text-green-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{easyMigrations}/{qlikExtensions.length}</p>
                  <p className="text-sm text-muted-foreground">Easy Migrations</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-orange-500/10">
                  <Star className="h-5 w-5 text-orange-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{avgMatchScore}%</p>
                  <p className="text-sm text-muted-foreground">Avg Match Score</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="mapping" data-testid="tab-mapping">
              <ArrowRight className="h-4 w-4 mr-2" />
              Extension Mapping
            </TabsTrigger>
            <TabsTrigger value="vendors" data-testid="tab-vendors">
              <Box className="h-4 w-4 mr-2" />
              Recommended Vendors
            </TabsTrigger>
            <TabsTrigger value="native" data-testid="tab-native">
              <Layers className="h-4 w-4 mr-2" />
              Native Alternatives
            </TabsTrigger>
          </TabsList>

          <TabsContent value="mapping" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Qlik Extensions Inventory</CardTitle>
                    <CardDescription>
                      Detected extensions with Power BI alternatives
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Search extensions..."
                        className="pl-9 w-64"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        data-testid="input-search"
                      />
                    </div>
                    <select
                      className="border rounded-md px-3 py-2 text-sm bg-background"
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      data-testid="select-category"
                    >
                      <option value="all">All Categories</option>
                      {categories.map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {filteredExtensions.map(ext => (
                    <div key={ext.id} className="p-4 rounded-lg border" data-testid={`extension-${ext.id}`}>
                      <div className="flex items-start gap-4">
                        <div className="p-2 rounded-lg bg-violet-500/10">
                          <Puzzle className="h-5 w-5 text-violet-500" />
                        </div>
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="font-medium">{ext.name}</h3>
                            <Badge variant="secondary">{ext.category}</Badge>
                            {getComplexityBadge(ext.migrationComplexity)}
                            <span className="text-sm text-muted-foreground">
                              {ext.usage} usages
                            </span>
                          </div>
                          <p className="text-sm text-muted-foreground mb-3">{ext.notes}</p>
                          
                          <div className="space-y-2">
                            <p className="text-sm font-medium flex items-center gap-2">
                              <ArrowRight className="h-4 w-4 text-cyan-500" />
                              Power BI Alternatives:
                            </p>
                            <div className="grid grid-cols-1 gap-2">
                              {ext.powerBiAlternatives.map((alt, i) => (
                                <div 
                                  key={i}
                                  className="p-3 rounded-lg bg-muted/50 flex items-center justify-between"
                                >
                                  <div className="flex items-center gap-3">
                                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center font-bold text-lg ${
                                      alt.matchScore >= 90 ? "bg-green-500/10 text-green-600" :
                                      alt.matchScore >= 80 ? "bg-amber-500/10 text-amber-600" :
                                      "bg-red-500/10 text-red-600"
                                    }`}>
                                      {alt.matchScore}
                                    </div>
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium">{alt.name}</span>
                                        {getTypeBadge(alt.type)}
                                      </div>
                                      <p className="text-sm text-muted-foreground">by {alt.vendor}</p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-4">
                                    <div className="text-right">
                                      <div className="flex flex-wrap gap-1 justify-end">
                                        {alt.features.slice(0, 3).map((f, j) => (
                                          <Badge key={j} variant="secondary" className="text-xs">{f}</Badge>
                                        ))}
                                      </div>
                                    </div>
                                    {alt.url && (
                                      <Button variant="ghost" size="sm" asChild>
                                        <a href={alt.url} target="_blank" rel="noopener noreferrer">
                                          <ExternalLink className="h-4 w-4" />
                                        </a>
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="vendors" className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              {[
                { name: "Inforiver", visuals: 5, desc: "Financial reporting, writeback, advanced matrices", icon: Table },
                { name: "xViz", visuals: 8, desc: "Enterprise visuals, advanced charts, KPIs", icon: BarChart3 },
                { name: "OKViz", visuals: 4, desc: "Bullet charts, smart filter, card visuals", icon: Gauge },
                { name: "ZoomCharts", visuals: 6, desc: "Interactive drilling, network diagrams", icon: GitBranch },
                { name: "Mapbox", visuals: 1, desc: "Advanced mapping, 3D visualization", icon: Map },
                { name: "Acterys", visuals: 2, desc: "Planning, budgeting, forecasting", icon: Calendar }
              ].map(vendor => (
                <Card key={vendor.name} className="hover:border-cyan-500/50 transition-colors">
                  <CardContent className="p-6">
                    <div className="flex items-start gap-4">
                      <div className="p-3 rounded-lg bg-muted">
                        <vendor.icon className="h-6 w-6" />
                      </div>
                      <div>
                        <h3 className="font-medium mb-1">{vendor.name}</h3>
                        <p className="text-sm text-muted-foreground mb-2">{vendor.desc}</p>
                        <Badge variant="outline">{vendor.visuals} visuals matched</Badge>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="native" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5" />
                  Native Power BI Visuals
                </CardTitle>
                <CardDescription>
                  Built-in Power BI visuals that replace common Qlik extensions
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  {[
                    { name: "Treemap", icon: Grid3X3, replaces: "Qlik Treemap Extension" },
                    { name: "Sankey Chart", icon: GitBranch, replaces: "Qlik Sankey" },
                    { name: "Word Cloud", icon: Sparkles, replaces: "Qlik Word Cloud" },
                    { name: "Gauge", icon: Gauge, replaces: "Qlik Gauge Extensions" },
                    { name: "Map Visual", icon: Map, replaces: "Basic Qlik Maps" },
                    { name: "Bullet Chart", icon: BarChart3, replaces: "Qlik Bullet Chart" },
                    { name: "Funnel Chart", icon: Filter, replaces: "Qlik Funnel" },
                    { name: "Waterfall Chart", icon: TrendingUp, replaces: "Qlik Waterfall" }
                  ].map((visual, i) => (
                    <div key={i} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                      <div className="p-2 rounded bg-blue-500/10">
                        <visual.icon className="h-4 w-4 text-blue-500" />
                      </div>
                      <div>
                        <p className="font-medium">{visual.name}</p>
                        <p className="text-xs text-muted-foreground">Replaces: {visual.replaces}</p>
                      </div>
                      <Badge className="ml-auto bg-green-500/10 text-green-500">No License</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
