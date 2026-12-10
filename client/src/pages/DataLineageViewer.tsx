import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { HelpTooltip } from "@/components/HelpTooltip";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Database,
  Cloud,
  FileSpreadsheet,
  ExternalLink,
  Search,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  Filter,
  ArrowRight,
  ArrowDown,
  Layers,
  Eye,
  EyeOff,
  Network,
  Server,
  FileBox,
  BarChart3,
  RefreshCw,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Info,
} from "lucide-react";
import { csvField } from "@shared/csv";

interface LineageNode {
  id: string;
  name: string;
  type: "source" | "table" | "qvd" | "dashboard" | "visualization";
  category?: string;
  vendor?: string;
  layer: number;
  recordCount?: number;
  refreshFrequency?: string;
  isOrphaned?: boolean;
}

interface LineageEdge {
  id: string;
  source: string;
  target: string;
  transformationType?: string;
}

const demoNodes: LineageNode[] = [
  // Layer 0 - Source Systems
  { id: "src-cdw", name: "Clinical Data Warehouse", type: "source", category: "database", vendor: "Oracle", layer: 0 },
  { id: "src-clarity", name: "Epic Clarity", type: "source", category: "database", vendor: "Epic", layer: 0 },
  { id: "src-caboodle", name: "Epic Caboodle", type: "source", category: "database", vendor: "Epic", layer: 0 },
  { id: "src-salesforce", name: "Salesforce", type: "source", category: "cloud_app", vendor: "Salesforce", layer: 0 },
  { id: "src-workday", name: "Workday", type: "source", category: "cloud_app", vendor: "Workday", layer: 0 },
  { id: "src-excel-finance", name: "Finance Excel", type: "source", category: "file_source", vendor: "Microsoft", layer: 0 },
  { id: "src-vizient", name: "Vizient", type: "source", category: "external_provider", vendor: "Vizient", layer: 0 },
  
  // Layer 1 - Source Tables
  { id: "tbl-patient", name: "dim_Patient", type: "table", layer: 1, recordCount: 2500000 },
  { id: "tbl-encounter", name: "fact_Encounter", type: "table", layer: 1, recordCount: 15000000 },
  { id: "tbl-provider", name: "dim_Provider", type: "table", layer: 1, recordCount: 8500 },
  { id: "tbl-diagnosis", name: "fact_Diagnosis", type: "table", layer: 1, recordCount: 45000000 },
  { id: "tbl-revenue", name: "fact_Revenue", type: "table", layer: 1, recordCount: 12000000 },
  { id: "tbl-hr-employee", name: "Employee", type: "table", layer: 1, recordCount: 35000 },
  { id: "tbl-quality", name: "Quality_Metrics", type: "table", layer: 1, recordCount: 500000 },
  { id: "tbl-budget", name: "Budget_FY25", type: "table", layer: 1, recordCount: 2500 },
  
  // Layer 2 - QVD Files
  { id: "qvd-patient", name: "Patient_Master.qvd", type: "qvd", layer: 2, recordCount: 2500000, refreshFrequency: "daily" },
  { id: "qvd-encounters", name: "Encounters_Monthly.qvd", type: "qvd", layer: 2, recordCount: 15000000, refreshFrequency: "daily" },
  { id: "qvd-providers", name: "Providers.qvd", type: "qvd", layer: 2, recordCount: 8500, refreshFrequency: "weekly" },
  { id: "qvd-clinical", name: "Clinical_Metrics.qvd", type: "qvd", layer: 2, recordCount: 45000000, refreshFrequency: "daily" },
  { id: "qvd-financial", name: "Financial_Summary.qvd", type: "qvd", layer: 2, recordCount: 12000000, refreshFrequency: "daily" },
  { id: "qvd-hr", name: "HR_Workforce.qvd", type: "qvd", layer: 2, recordCount: 35000, refreshFrequency: "weekly" },
  { id: "qvd-quality", name: "Quality_Benchmarks.qvd", type: "qvd", layer: 2, recordCount: 500000, refreshFrequency: "monthly" },
  { id: "qvd-orphan", name: "Legacy_Data.qvd", type: "qvd", layer: 2, recordCount: 100000, isOrphaned: true },
  
  // Layer 3 - Dashboards
  { id: "dash-exec", name: "Executive Summary", type: "dashboard", layer: 3 },
  { id: "dash-quality", name: "Quality & Safety", type: "dashboard", layer: 3 },
  { id: "dash-finance", name: "Financial Performance", type: "dashboard", layer: 3 },
  { id: "dash-clinical", name: "Clinical Operations", type: "dashboard", layer: 3 },
  { id: "dash-hr", name: "Workforce Analytics", type: "dashboard", layer: 3 },
  { id: "dash-ed", name: "ED Throughput", type: "dashboard", layer: 3 },
  
  // Layer 4 - Visualizations
  { id: "viz-kpi-los", name: "Avg Length of Stay", type: "visualization", layer: 4 },
  { id: "viz-kpi-readmit", name: "Readmission Rate", type: "visualization", layer: 4 },
  { id: "viz-chart-revenue", name: "Revenue Trend", type: "visualization", layer: 4 },
  { id: "viz-chart-volume", name: "Patient Volume", type: "visualization", layer: 4 },
  { id: "viz-table-quality", name: "Quality Scorecard", type: "visualization", layer: 4 },
];

const demoEdges: LineageEdge[] = [
  // Source to Tables
  { id: "e1", source: "src-clarity", target: "tbl-patient", transformationType: "direct" },
  { id: "e2", source: "src-clarity", target: "tbl-encounter", transformationType: "direct" },
  { id: "e3", source: "src-clarity", target: "tbl-diagnosis", transformationType: "direct" },
  { id: "e4", source: "src-caboodle", target: "tbl-provider", transformationType: "direct" },
  { id: "e5", source: "src-ohaa", target: "tbl-revenue", transformationType: "direct" },
  { id: "e6", source: "src-workday", target: "tbl-hr-employee", transformationType: "api" },
  { id: "e7", source: "src-vizient", target: "tbl-quality", transformationType: "api" },
  { id: "e8", source: "src-excel-finance", target: "tbl-budget", transformationType: "file" },
  
  // Tables to QVDs
  { id: "e9", source: "tbl-patient", target: "qvd-patient", transformationType: "load" },
  { id: "e10", source: "tbl-encounter", target: "qvd-encounters", transformationType: "load" },
  { id: "e11", source: "tbl-provider", target: "qvd-providers", transformationType: "load" },
  { id: "e12", source: "tbl-diagnosis", target: "qvd-clinical", transformationType: "aggregated" },
  { id: "e13", source: "tbl-revenue", target: "qvd-financial", transformationType: "aggregated" },
  { id: "e14", source: "tbl-hr-employee", target: "qvd-hr", transformationType: "load" },
  { id: "e15", source: "tbl-quality", target: "qvd-quality", transformationType: "load" },
  
  // QVDs to Dashboards
  { id: "e16", source: "qvd-patient", target: "dash-exec", transformationType: "joined" },
  { id: "e17", source: "qvd-encounters", target: "dash-exec", transformationType: "joined" },
  { id: "e18", source: "qvd-financial", target: "dash-exec", transformationType: "joined" },
  { id: "e19", source: "qvd-clinical", target: "dash-quality", transformationType: "joined" },
  { id: "e20", source: "qvd-quality", target: "dash-quality", transformationType: "direct" },
  { id: "e21", source: "qvd-financial", target: "dash-finance", transformationType: "direct" },
  { id: "e22", source: "qvd-encounters", target: "dash-clinical", transformationType: "direct" },
  { id: "e23", source: "qvd-clinical", target: "dash-clinical", transformationType: "joined" },
  { id: "e24", source: "qvd-hr", target: "dash-hr", transformationType: "direct" },
  { id: "e25", source: "qvd-patient", target: "dash-ed", transformationType: "filtered" },
  { id: "e26", source: "qvd-encounters", target: "dash-ed", transformationType: "filtered" },
  
  // Dashboards to Visualizations
  { id: "e27", source: "dash-exec", target: "viz-kpi-los", transformationType: "calculated" },
  { id: "e28", source: "dash-exec", target: "viz-kpi-readmit", transformationType: "calculated" },
  { id: "e29", source: "dash-finance", target: "viz-chart-revenue", transformationType: "direct" },
  { id: "e30", source: "dash-clinical", target: "viz-chart-volume", transformationType: "direct" },
  { id: "e31", source: "dash-quality", target: "viz-table-quality", transformationType: "direct" },
];

const nodeTypeIcons = {
  source: Server,
  table: Database,
  qvd: FileBox,
  dashboard: BarChart3,
  visualization: Eye,
};

const nodeTypeColors = {
  source: "bg-blue-500",
  table: "bg-purple-500",
  qvd: "bg-orange-500",
  dashboard: "bg-green-500",
  visualization: "bg-pink-500",
};

const nodeTypeBorders = {
  source: "border-blue-300",
  table: "border-purple-300",
  qvd: "border-orange-300",
  dashboard: "border-green-300",
  visualization: "border-pink-300",
};

const categoryColors = {
  database: "bg-indigo-100 text-indigo-700",
  cloud_app: "bg-cyan-100 text-cyan-700",
  file_source: "bg-amber-100 text-amber-700",
  external_provider: "bg-rose-100 text-rose-700",
};

const layerLabels = ["Source Systems", "Source Tables", "QVD Files", "Dashboards", "Visualizations"];

export default function DataLineageViewer() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedNode, setSelectedNode] = useState<LineageNode | null>(null);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [showOrphaned, setShowOrphaned] = useState(true);
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const [selectedDashboard, setSelectedDashboard] = useState<string>("all");

  const { data: apiNodes, isLoading: isLoadingNodes } = useQuery<LineageNode[]>({
    queryKey: ["/api/data-lineage/nodes"],
  });

  const { data: apiEdges, isLoading: isLoadingEdges } = useQuery<LineageEdge[]>({
    queryKey: ["/api/data-lineage/edges"],
  });

  const nodes = isDemoMode ? demoNodes : (apiNodes ?? []);
  const edges = isDemoMode ? demoEdges : (apiEdges ?? []);

  const handleExportLineage = () => {
    const headers = ["Node ID", "Name", "Type", "Layer", "Category", "Vendor", "Record Count", "Connections"];
    const rows = filteredNodes.map((node) => {
      const incomingEdges = edges.filter((e) => e.target === node.id).length;
      const outgoingEdges = edges.filter((e) => e.source === node.id).length;
      return [
        node.id,
        node.name,
        node.type,
        node.layer,
        node.category || "",
        node.vendor || "",
        node.recordCount || "",
        `${incomingEdges} in / ${outgoingEdges} out`,
      ];
    });
    const csvContent = [headers.join(","), ...rows.map((row) => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `data-lineage-export-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredNodes = useMemo(() => {
    let filtered = nodes;
    if (searchTerm) {
      filtered = filtered.filter((n) => n.name.toLowerCase().includes(searchTerm.toLowerCase()));
    }
    if (!showOrphaned) {
      filtered = filtered.filter((n) => !n.isOrphaned);
    }
    if (selectedDashboard !== "all") {
      const dashboardEdges = edges.filter((e) => e.target === selectedDashboard);
      const upstreamNodeIds = new Set<string>();
      const collectUpstream = (nodeId: string) => {
        upstreamNodeIds.add(nodeId);
        edges.filter((e) => e.target === nodeId).forEach((e) => collectUpstream(e.source));
      };
      collectUpstream(selectedDashboard);
      filtered = filtered.filter((n) => upstreamNodeIds.has(n.id));
    }
    return filtered;
  }, [nodes, edges, searchTerm, showOrphaned, selectedDashboard]);

  const nodesByLayer = useMemo(() => {
    const layers: LineageNode[][] = [[], [], [], [], []];
    filteredNodes.forEach((node) => {
      if (layers[node.layer]) {
        layers[node.layer].push(node);
      }
    });
    return layers;
  }, [filteredNodes]);

  const getUpstreamNodes = (nodeId: string): LineageNode[] => {
    const upstreamEdges = edges.filter((e) => e.target === nodeId);
    return nodes.filter((n) => upstreamEdges.some((e) => e.source === n.id));
  };

  const getDownstreamNodes = (nodeId: string): LineageNode[] => {
    const downstreamEdges = edges.filter((e) => e.source === nodeId);
    return nodes.filter((n) => downstreamEdges.some((e) => e.target === n.id));
  };

  const dashboards = nodes.filter((n) => n.type === "dashboard");
  const orphanedCount = nodes.filter((n) => n.isOrphaned).length;

  const stats = {
    sources: nodes.filter((n) => n.type === "source").length,
    tables: nodes.filter((n) => n.type === "table").length,
    qvds: nodes.filter((n) => n.type === "qvd").length,
    dashboards: nodes.filter((n) => n.type === "dashboard").length,
    visualizations: nodes.filter((n) => n.type === "visualization").length,
    orphaned: orphanedCount,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Network className="h-6 w-6 text-primary" />
            Data Lineage Viewer
          </h1>
          <p className="text-muted-foreground mt-1">
            Visualize data flow from source systems to dashboard visualizations
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" data-testid="button-refresh-lineage">
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" data-testid="button-export-lineage" onClick={handleExportLineage}>
            <Download className="h-4 w-4 mr-2" />
            Export
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-6">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-blue-100">
                <Server className="h-4 w-4 text-blue-600" />
              </div>
              <div>
                <div className="text-xl font-bold">{stats.sources}</div>
                <div className="text-xs text-muted-foreground">Sources</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-purple-100">
                <Database className="h-4 w-4 text-purple-600" />
              </div>
              <div>
                <div className="text-xl font-bold">{stats.tables}</div>
                <div className="text-xs text-muted-foreground">Tables</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-orange-100">
                <FileBox className="h-4 w-4 text-orange-600" />
              </div>
              <div>
                <div className="text-xl font-bold">{stats.qvds}</div>
                <div className="text-xs text-muted-foreground">QVD Files</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-green-100">
                <BarChart3 className="h-4 w-4 text-green-600" />
              </div>
              <div>
                <div className="text-xl font-bold">{stats.dashboards}</div>
                <div className="text-xs text-muted-foreground">Dashboards</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-pink-100">
                <Eye className="h-4 w-4 text-pink-600" />
              </div>
              <div>
                <div className="text-xl font-bold">{stats.visualizations}</div>
                <div className="text-xs text-muted-foreground">Visualizations</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className={orphanedCount > 0 ? "border-yellow-300 bg-yellow-50/50" : ""}>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-yellow-100">
                <AlertTriangle className="h-4 w-4 text-yellow-600" />
              </div>
              <div>
                <div className="text-xl font-bold text-yellow-700">{stats.orphaned}</div>
                <div className="text-xs text-muted-foreground">Orphaned</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                Lineage Graph
                <HelpTooltip content="Interactive visualization showing how data flows from source systems through QVD files to dashboards and visualizations" />
              </CardTitle>
              <CardDescription>
                Click on any node to see upstream and downstream dependencies
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search nodes..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-48"
                  data-testid="input-search-lineage"
                />
              </div>
              <Select value={selectedDashboard} onValueChange={setSelectedDashboard}>
                <SelectTrigger className="w-48">
                  <SelectValue placeholder="Filter by dashboard" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Dashboards</SelectItem>
                  {dashboards.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant={showOrphaned ? "secondary" : "outline"}
                size="sm"
                onClick={() => setShowOrphaned(!showOrphaned)}
                data-testid="button-toggle-orphaned"
              >
                {showOrphaned ? <Eye className="h-4 w-4 mr-1" /> : <EyeOff className="h-4 w-4 mr-1" />}
                Orphaned
              </Button>
              <div className="flex items-center gap-1 border rounded-md">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setZoomLevel(Math.max(50, zoomLevel - 10))}
                  disabled={zoomLevel <= 50}
                >
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <span className="text-sm w-12 text-center">{zoomLevel}%</span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setZoomLevel(Math.min(150, zoomLevel + 10))}
                  disabled={zoomLevel >= 150}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div 
            className="relative border rounded-lg bg-muted/20 overflow-auto"
            style={{ 
              minHeight: "600px",
              transform: `scale(${zoomLevel / 100})`,
              transformOrigin: "top left",
            }}
          >
            <div className="p-6" style={{ width: `${100 * (100 / zoomLevel)}%` }}>
              <div className="flex gap-8">
                {nodesByLayer.map((layerNodes, layerIndex) => (
                  <div key={layerIndex} className="flex flex-col gap-4 min-w-[200px]">
                    <div className="text-sm font-medium text-muted-foreground text-center border-b pb-2">
                      {layerLabels[layerIndex]}
                    </div>
                    <div className="flex flex-col gap-3">
                      {layerNodes.map((node) => {
                        const Icon = nodeTypeIcons[node.type];
                        const isSelected = selectedNode?.id === node.id;
                        const isUpstream = selectedNode && getUpstreamNodes(selectedNode.id).some((n) => n.id === node.id);
                        const isDownstream = selectedNode && getDownstreamNodes(selectedNode.id).some((n) => n.id === node.id);
                        
                        return (
                          <Tooltip key={node.id}>
                            <TooltipTrigger asChild>
                              <div
                                className={`
                                  relative p-3 rounded-lg border-2 cursor-pointer transition-all
                                  ${nodeTypeBorders[node.type]}
                                  ${isSelected ? "ring-2 ring-primary shadow-lg" : ""}
                                  ${isUpstream ? "ring-2 ring-blue-400" : ""}
                                  ${isDownstream ? "ring-2 ring-green-400" : ""}
                                  ${node.isOrphaned ? "border-dashed border-yellow-400 bg-yellow-50" : "bg-background"}
                                  hover-elevate
                                `}
                                onClick={() => setSelectedNode(isSelected ? null : node)}
                                data-testid={`node-${node.id}`}
                              >
                                <div className="flex items-center gap-2">
                                  <div className={`p-1.5 rounded ${nodeTypeColors[node.type]} text-white`}>
                                    <Icon className="h-3 w-3" />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-sm font-medium truncate">{node.name}</div>
                                    {node.category && (
                                      <Badge variant="outline" className={`text-xs mt-1 ${categoryColors[node.category as keyof typeof categoryColors] || ""}`}>
                                        {node.vendor || node.category}
                                      </Badge>
                                    )}
                                    {node.recordCount && (
                                      <div className="text-xs text-muted-foreground mt-1">
                                        {node.recordCount.toLocaleString()} records
                                      </div>
                                    )}
                                  </div>
                                  {node.isOrphaned && (
                                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                                  )}
                                </div>
                              </div>
                            </TooltipTrigger>
                            <TooltipContent side="right" className="max-w-xs">
                              <div className="space-y-1">
                                <p className="font-medium">{node.name}</p>
                                {node.recordCount && <p>Records: {node.recordCount.toLocaleString()}</p>}
                                {node.refreshFrequency && <p>Refresh: {node.refreshFrequency}</p>}
                                {node.isOrphaned && <p className="text-yellow-600">This data is loaded but not used in any visualization</p>}
                                <p className="text-xs text-muted-foreground">Click to see dependencies</p>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {selectedNode && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowRight className="h-5 w-5 text-blue-500 rotate-180" />
                Upstream Dependencies
              </CardTitle>
              <CardDescription>Data sources feeding into {selectedNode.name}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {getUpstreamNodes(selectedNode.id).length === 0 ? (
                  <p className="text-sm text-muted-foreground">No upstream dependencies (this is a root source)</p>
                ) : (
                  getUpstreamNodes(selectedNode.id).map((node) => {
                    const Icon = nodeTypeIcons[node.type];
                    return (
                      <div
                        key={node.id}
                        className="flex items-center gap-3 p-2 rounded-lg bg-muted/50 cursor-pointer hover-elevate"
                        onClick={() => setSelectedNode(node)}
                      >
                        <div className={`p-1.5 rounded ${nodeTypeColors[node.type]} text-white`}>
                          <Icon className="h-3 w-3" />
                        </div>
                        <div className="flex-1">
                          <div className="text-sm font-medium">{node.name}</div>
                          <div className="text-xs text-muted-foreground capitalize">{node.type}</div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    );
                  })
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowRight className="h-5 w-5 text-green-500" />
                Downstream Consumers
              </CardTitle>
              <CardDescription>Elements that depend on {selectedNode.name}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {getDownstreamNodes(selectedNode.id).length === 0 ? (
                  <div className="flex items-center gap-2 text-sm text-yellow-600">
                    <AlertTriangle className="h-4 w-4" />
                    No downstream consumers (orphaned data)
                  </div>
                ) : (
                  getDownstreamNodes(selectedNode.id).map((node) => {
                    const Icon = nodeTypeIcons[node.type];
                    return (
                      <div
                        key={node.id}
                        className="flex items-center gap-3 p-2 rounded-lg bg-muted/50 cursor-pointer hover-elevate"
                        onClick={() => setSelectedNode(node)}
                      >
                        <div className={`p-1.5 rounded ${nodeTypeColors[node.type]} text-white`}>
                          <Icon className="h-3 w-3" />
                        </div>
                        <div className="flex-1">
                          <div className="text-sm font-medium">{node.name}</div>
                          <div className="text-xs text-muted-foreground capitalize">{node.type}</div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    );
                  })
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" />
            Node Legend
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-4">
            {(Object.keys(nodeTypeIcons) as Array<keyof typeof nodeTypeIcons>).map((type) => {
              const Icon = nodeTypeIcons[type];
              return (
                <div key={type} className="flex items-center gap-2">
                  <div className={`p-1.5 rounded ${nodeTypeColors[type]} text-white`}>
                    <Icon className="h-3 w-3" />
                  </div>
                  <span className="text-sm capitalize">{type.replace("_", " ")}</span>
                </div>
              );
            })}
            <div className="flex items-center gap-2 pl-4 border-l">
              <div className="p-1.5 rounded border-2 border-dashed border-yellow-400 bg-yellow-50">
                <AlertTriangle className="h-3 w-3 text-yellow-500" />
              </div>
              <span className="text-sm">Orphaned Data</span>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}