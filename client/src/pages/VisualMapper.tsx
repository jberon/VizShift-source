import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  BarChart3,
  LineChart,
  PieChart,
  Table2,
  ArrowRight,
  Palette,
  Download,
  Plus,
  Edit,
  Trash2,
  MoreVertical,
  Gauge,
  Grid3X3,
  Square,
  Filter,
  MapPin,
  Type,
  Layers,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { VisualMapping, ThemeDefinition, ConversionJob } from "@shared/schema";

const qlikChartTypes = [
  "bar_chart",
  "line_chart",
  "combo_chart",
  "pie_chart",
  "scatter_chart",
  "treemap",
  "pivot_table",
  "straight_table",
  "kpi",
  "gauge",
  "text_object",
  "list_box",
  "filter_pane",
  "button",
  "container",
  "map",
  "waterfall",
  "boxplot",
  "distribution_plot",
  "histogram",
  "mekko_chart",
  "custom_extension",
] as const;

const powerbiVisualTypes = [
  "clusteredBarChart",
  "clusteredColumnChart",
  "stackedBarChart",
  "stackedColumnChart",
  "lineChart",
  "areaChart",
  "lineStackedColumnComboChart",
  "pieChart",
  "donutChart",
  "scatterChart",
  "treemap",
  "matrix",
  "table",
  "card",
  "multiRowCard",
  "gauge",
  "textbox",
  "slicer",
  "shape",
  "azureMap",
  "filledMap",
  "waterfallChart",
  "boxWhisker",
  "ribbon",
  "funnel",
  "decompositionTree",
  "keyInfluencers",
  "customVisual",
] as const;

const qlikChartLabels: Record<string, string> = {
  bar_chart: "Bar Chart",
  line_chart: "Line Chart",
  combo_chart: "Combo Chart",
  pie_chart: "Pie Chart",
  scatter_chart: "Scatter Chart",
  treemap: "Treemap",
  pivot_table: "Pivot Table",
  straight_table: "Straight Table",
  kpi: "KPI",
  gauge: "Gauge",
  text_object: "Text Object",
  list_box: "List Box",
  filter_pane: "Filter Pane",
  button: "Button",
  container: "Container",
  map: "Map",
  waterfall: "Waterfall",
  boxplot: "Box Plot",
  distribution_plot: "Distribution Plot",
  histogram: "Histogram",
  mekko_chart: "Mekko Chart",
  custom_extension: "Custom Extension",
};

const powerbiVisualLabels: Record<string, string> = {
  clusteredBarChart: "Clustered Bar Chart",
  clusteredColumnChart: "Clustered Column Chart",
  stackedBarChart: "Stacked Bar Chart",
  stackedColumnChart: "Stacked Column Chart",
  lineChart: "Line Chart",
  areaChart: "Area Chart",
  lineStackedColumnComboChart: "Line & Stacked Column",
  pieChart: "Pie Chart",
  donutChart: "Donut Chart",
  scatterChart: "Scatter Chart",
  treemap: "Treemap",
  matrix: "Matrix",
  table: "Table",
  card: "Card",
  multiRowCard: "Multi-Row Card",
  gauge: "Gauge",
  textbox: "Textbox",
  slicer: "Slicer",
  shape: "Shape",
  azureMap: "Azure Map",
  filledMap: "Filled Map",
  waterfallChart: "Waterfall Chart",
  boxWhisker: "Box & Whisker",
  ribbon: "Ribbon Chart",
  funnel: "Funnel",
  decompositionTree: "Decomposition Tree",
  keyInfluencers: "Key Influencers",
  customVisual: "Custom Visual",
};

function getQlikChartIcon(type: string) {
  switch (type) {
    case "bar_chart":
      return <BarChart3 className="h-4 w-4" />;
    case "line_chart":
      return <LineChart className="h-4 w-4" />;
    case "pie_chart":
      return <PieChart className="h-4 w-4" />;
    case "pivot_table":
    case "straight_table":
      return <Table2 className="h-4 w-4" />;
    case "gauge":
    case "kpi":
      return <Gauge className="h-4 w-4" />;
    case "treemap":
      return <Grid3X3 className="h-4 w-4" />;
    case "filter_pane":
    case "list_box":
      return <Filter className="h-4 w-4" />;
    case "map":
      return <MapPin className="h-4 w-4" />;
    case "text_object":
      return <Type className="h-4 w-4" />;
    case "container":
      return <Layers className="h-4 w-4" />;
    default:
      return <Square className="h-4 w-4" />;
  }
}

function getPowerBIVisualIcon(type: string) {
  switch (type) {
    case "clusteredBarChart":
    case "clusteredColumnChart":
    case "stackedBarChart":
    case "stackedColumnChart":
      return <BarChart3 className="h-4 w-4" />;
    case "lineChart":
    case "areaChart":
      return <LineChart className="h-4 w-4" />;
    case "pieChart":
    case "donutChart":
      return <PieChart className="h-4 w-4" />;
    case "matrix":
    case "table":
      return <Table2 className="h-4 w-4" />;
    case "gauge":
    case "card":
    case "multiRowCard":
      return <Gauge className="h-4 w-4" />;
    case "treemap":
      return <Grid3X3 className="h-4 w-4" />;
    case "slicer":
      return <Filter className="h-4 w-4" />;
    case "azureMap":
    case "filledMap":
      return <MapPin className="h-4 w-4" />;
    case "textbox":
      return <Type className="h-4 w-4" />;
    default:
      return <Square className="h-4 w-4" />;
  }
}

export default function VisualMapper() {
  const { toast } = useToast();
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [isCreateMappingOpen, setIsCreateMappingOpen] = useState(false);
  const [isCreateThemeOpen, setIsCreateThemeOpen] = useState(false);
  const [editingMapping, setEditingMapping] = useState<VisualMapping | null>(null);

  const [newMapping, setNewMapping] = useState({
    qlikObjectId: "",
    qlikChartType: "bar_chart" as typeof qlikChartTypes[number],
    powerbiVisualType: "clusteredBarChart" as typeof powerbiVisualTypes[number],
    title: "",
    sheetName: "",
    positionX: 0,
    positionY: 0,
    width: 400,
    height: 300,
    dimensions: "[]",
    measures: "[]",
    conversionNotes: "",
    requiresCustomVisual: false,
  });

  const [newTheme, setNewTheme] = useState({
    name: "",
    primaryColor: "#2563eb",
    secondaryColors: "",
    fontFamily: "Segoe UI",
    chartColors: "",
  });

  const { data: jobs, isLoading: jobsLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: mappings, isLoading: mappingsLoading } = useQuery<VisualMapping[]>({
    queryKey: ["/api/visual-mappings", selectedJobId],
    enabled: !!selectedJobId,
  });

  const { data: themes, isLoading: themesLoading } = useQuery<ThemeDefinition[]>({
    queryKey: ["/api/themes", selectedJobId],
    enabled: !!selectedJobId,
  });

  const createMappingMutation = useMutation({
    mutationFn: async (data: typeof newMapping) => {
      let dimensions = [];
      let measures = [];
      try {
        dimensions = JSON.parse(data.dimensions);
      } catch {
        dimensions = [];
      }
      try {
        measures = JSON.parse(data.measures);
      } catch {
        measures = [];
      }
      return apiRequest("POST", "/api/visual-mappings", {
        jobId: selectedJobId,
        qlikObjectId: data.qlikObjectId,
        qlikChartType: data.qlikChartType,
        powerbiVisualType: data.powerbiVisualType,
        title: data.title,
        sheetName: data.sheetName,
        positionX: data.positionX,
        positionY: data.positionY,
        width: data.width,
        height: data.height,
        dimensions,
        measures,
        conversionNotes: data.conversionNotes,
        requiresCustomVisual: data.requiresCustomVisual ? 1 : 0,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/visual-mappings", selectedJobId] });
      setIsCreateMappingOpen(false);
      resetMappingForm();
      toast({ title: "Visual mapping created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create visual mapping", variant: "destructive" });
    },
  });

  const updateMappingMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<VisualMapping> }) => {
      return apiRequest("PATCH", `/api/visual-mappings/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/visual-mappings", selectedJobId] });
      setEditingMapping(null);
      toast({ title: "Visual mapping updated" });
    },
    onError: () => {
      toast({ title: "Failed to update visual mapping", variant: "destructive" });
    },
  });

  const deleteMappingMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/visual-mappings/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/visual-mappings", selectedJobId] });
      toast({ title: "Visual mapping deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete visual mapping", variant: "destructive" });
    },
  });

  const createThemeMutation = useMutation({
    mutationFn: async (data: typeof newTheme) => {
      const secondaryColors = data.secondaryColors.split(",").map((c) => c.trim()).filter(Boolean);
      const chartColors = data.chartColors.split(",").map((c) => c.trim()).filter(Boolean);
      return apiRequest("POST", "/api/themes", {
        jobId: selectedJobId,
        name: data.name,
        primaryColor: data.primaryColor,
        secondaryColors,
        fontFamily: data.fontFamily,
        chartColors,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/themes", selectedJobId] });
      setIsCreateThemeOpen(false);
      setNewTheme({ name: "", primaryColor: "#2563eb", secondaryColors: "", fontFamily: "Segoe UI", chartColors: "" });
      toast({ title: "Theme created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create theme", variant: "destructive" });
    },
  });

  const exportThemeMutation = useMutation({
    mutationFn: async (themeId: string) => {
      const response = await apiRequest("POST", `/api/themes/${themeId}/export`);
      return response.json();
    },
    onSuccess: (data: { json: string }) => {
      const blob = new Blob([data.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "powerbi-theme.json";
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Theme exported successfully" });
    },
    onError: () => {
      toast({ title: "Failed to export theme", variant: "destructive" });
    },
  });

  const deleteThemeMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/themes/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/themes", selectedJobId] });
      toast({ title: "Theme deleted" });
    },
  });

  const resetMappingForm = () => {
    setNewMapping({
      qlikObjectId: "",
      qlikChartType: "bar_chart",
      powerbiVisualType: "clusteredBarChart",
      title: "",
      sheetName: "",
      positionX: 0,
      positionY: 0,
      width: 400,
      height: 300,
      dimensions: "[]",
      measures: "[]",
      conversionNotes: "",
      requiresCustomVisual: false,
    });
  };

  const handleEditMapping = (mapping: VisualMapping) => {
    setEditingMapping(mapping);
    setNewMapping({
      qlikObjectId: mapping.qlikObjectId || "",
      qlikChartType: mapping.qlikChartType as typeof qlikChartTypes[number],
      powerbiVisualType: mapping.powerbiVisualType as typeof powerbiVisualTypes[number],
      title: mapping.title || "",
      sheetName: mapping.sheetName || "",
      positionX: mapping.positionX || 0,
      positionY: mapping.positionY || 0,
      width: mapping.width || 400,
      height: mapping.height || 300,
      dimensions: JSON.stringify(mapping.dimensions || []),
      measures: JSON.stringify(mapping.measures || []),
      conversionNotes: mapping.conversionNotes || "",
      requiresCustomVisual: (mapping.requiresCustomVisual ?? 0) === 1,
    });
    setIsCreateMappingOpen(true);
  };

  const handleSaveMapping = () => {
    if (editingMapping) {
      let dimensions = [];
      let measures = [];
      try {
        dimensions = JSON.parse(newMapping.dimensions);
      } catch {
        dimensions = [];
      }
      try {
        measures = JSON.parse(newMapping.measures);
      } catch {
        measures = [];
      }
      updateMappingMutation.mutate({
        id: editingMapping.id,
        data: {
          qlikObjectId: newMapping.qlikObjectId,
          qlikChartType: newMapping.qlikChartType,
          powerbiVisualType: newMapping.powerbiVisualType,
          title: newMapping.title,
          sheetName: newMapping.sheetName,
          positionX: newMapping.positionX,
          positionY: newMapping.positionY,
          width: newMapping.width,
          height: newMapping.height,
          dimensions,
          measures,
          conversionNotes: newMapping.conversionNotes,
          requiresCustomVisual: newMapping.requiresCustomVisual ? 1 : 0,
        },
      });
    } else {
      createMappingMutation.mutate(newMapping);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
            Visual & Chart Mapper
          </h1>
          <p className="text-muted-foreground">
            Map Qlik chart objects to Power BI visual types and manage theme definitions
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Select value={selectedJobId} onValueChange={setSelectedJobId}>
            <SelectTrigger className="w-64" data-testid="select-job">
              <SelectValue placeholder="Select a conversion job" />
            </SelectTrigger>
            <SelectContent>
              {jobs?.map((job) => (
                <SelectItem key={job.id} value={job.id}>
                  {job.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!selectedJobId ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <BarChart3 className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Select a Conversion Job</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Choose a conversion job from the dropdown above to view and manage visual mappings and theme definitions.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0 pb-4">
              <div>
                <CardTitle>Visual Mappings</CardTitle>
                <CardDescription>
                  Map Qlik chart types to their Power BI visual equivalents
                </CardDescription>
              </div>
              <Dialog
                open={isCreateMappingOpen}
                onOpenChange={(open) => {
                  setIsCreateMappingOpen(open);
                  if (!open) {
                    setEditingMapping(null);
                    resetMappingForm();
                  }
                }}
              >
                <DialogTrigger asChild>
                  <Button data-testid="button-add-mapping">
                    <Plus className="mr-2 h-4 w-4" />
                    Add Mapping
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>
                      {editingMapping ? "Edit Visual Mapping" : "Add Visual Mapping"}
                    </DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 pt-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Qlik Object ID</Label>
                        <Input
                          data-testid="input-qlik-object-id"
                          value={newMapping.qlikObjectId}
                          onChange={(e) => setNewMapping({ ...newMapping, qlikObjectId: e.target.value })}
                          placeholder="e.g., CH01"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Title</Label>
                        <Input
                          data-testid="input-title"
                          value={newMapping.title}
                          onChange={(e) => setNewMapping({ ...newMapping, title: e.target.value })}
                          placeholder="e.g., Sales Overview"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Qlik Chart Type</Label>
                        <Select
                          value={newMapping.qlikChartType}
                          onValueChange={(val) => setNewMapping({ ...newMapping, qlikChartType: val as typeof newMapping.qlikChartType })}
                        >
                          <SelectTrigger data-testid="select-qlik-chart-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {qlikChartTypes.map((type) => (
                              <SelectItem key={type} value={type}>
                                {qlikChartLabels[type] || type}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>Power BI Visual Type</Label>
                        <Select
                          value={newMapping.powerbiVisualType}
                          onValueChange={(val) => setNewMapping({ ...newMapping, powerbiVisualType: val as typeof newMapping.powerbiVisualType })}
                        >
                          <SelectTrigger data-testid="select-powerbi-visual-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {powerbiVisualTypes.map((type) => (
                              <SelectItem key={type} value={type}>
                                {powerbiVisualLabels[type] || type}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Sheet Name</Label>
                      <Input
                        data-testid="input-sheet-name"
                        value={newMapping.sheetName}
                        onChange={(e) => setNewMapping({ ...newMapping, sheetName: e.target.value })}
                        placeholder="e.g., Dashboard"
                      />
                    </div>

                    <div className="grid grid-cols-4 gap-4">
                      <div className="space-y-2">
                        <Label>Position X</Label>
                        <Input
                          data-testid="input-position-x"
                          type="number"
                          value={newMapping.positionX}
                          onChange={(e) => setNewMapping({ ...newMapping, positionX: parseInt(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Position Y</Label>
                        <Input
                          data-testid="input-position-y"
                          type="number"
                          value={newMapping.positionY}
                          onChange={(e) => setNewMapping({ ...newMapping, positionY: parseInt(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Width</Label>
                        <Input
                          data-testid="input-width"
                          type="number"
                          value={newMapping.width}
                          onChange={(e) => setNewMapping({ ...newMapping, width: parseInt(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Height</Label>
                        <Input
                          data-testid="input-height"
                          type="number"
                          value={newMapping.height}
                          onChange={(e) => setNewMapping({ ...newMapping, height: parseInt(e.target.value) || 0 })}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Dimensions (JSON array)</Label>
                      <Textarea
                        data-testid="input-dimensions"
                        value={newMapping.dimensions}
                        onChange={(e) => setNewMapping({ ...newMapping, dimensions: e.target.value })}
                        placeholder='["Category", "Region"]'
                        className="font-mono text-sm"
                        rows={2}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Measures (JSON array)</Label>
                      <Textarea
                        data-testid="input-measures"
                        value={newMapping.measures}
                        onChange={(e) => setNewMapping({ ...newMapping, measures: e.target.value })}
                        placeholder='["Sum(Sales)", "Avg(Quantity)"]'
                        className="font-mono text-sm"
                        rows={2}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Conversion Notes</Label>
                      <Textarea
                        data-testid="input-conversion-notes"
                        value={newMapping.conversionNotes}
                        onChange={(e) => setNewMapping({ ...newMapping, conversionNotes: e.target.value })}
                        placeholder="Any notes about the conversion..."
                        rows={2}
                      />
                    </div>

                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="requires-custom-visual"
                        checked={newMapping.requiresCustomVisual}
                        onCheckedChange={(checked) => setNewMapping({ ...newMapping, requiresCustomVisual: !!checked })}
                        data-testid="checkbox-requires-custom-visual"
                      />
                      <Label htmlFor="requires-custom-visual">Requires Custom Visual</Label>
                    </div>

                    <Button
                      className="w-full"
                      onClick={handleSaveMapping}
                      disabled={!newMapping.qlikChartType || !newMapping.powerbiVisualType || createMappingMutation.isPending || updateMappingMutation.isPending}
                      data-testid="button-save-mapping"
                    >
                      {(createMappingMutation.isPending || updateMappingMutation.isPending) 
                        ? "Saving..." 
                        : editingMapping 
                          ? "Update Mapping" 
                          : "Add Mapping"
                      }
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </CardHeader>
            <CardContent>
              {mappingsLoading ? (
                <div className="space-y-3">
                  {[...Array(3)].map((_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : !mappings?.length ? (
                <div className="text-center py-8 text-muted-foreground">
                  No visual mappings found. Add a mapping to get started.
                </div>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Qlik Chart</TableHead>
                        <TableHead className="w-8"></TableHead>
                        <TableHead>Power BI Visual</TableHead>
                        <TableHead>Title</TableHead>
                        <TableHead>Sheet</TableHead>
                        <TableHead>Position</TableHead>
                        <TableHead>Size</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="w-[70px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {mappings.map((mapping) => (
                        <TableRow key={mapping.id} data-testid={`row-mapping-${mapping.id}`}>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              {getQlikChartIcon(mapping.qlikChartType)}
                              <span className="text-sm">
                                {qlikChartLabels[mapping.qlikChartType] || mapping.qlikChartType}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              {getPowerBIVisualIcon(mapping.powerbiVisualType)}
                              <span className="text-sm">
                                {powerbiVisualLabels[mapping.powerbiVisualType] || mapping.powerbiVisualType}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>{mapping.title || "-"}</TableCell>
                          <TableCell>{mapping.sheetName || "-"}</TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            ({mapping.positionX ?? 0}, {mapping.positionY ?? 0})
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {mapping.width ?? 0} × {mapping.height ?? 0}
                          </TableCell>
                          <TableCell>
                            {mapping.requiresCustomVisual === 1 && (
                              <Badge variant="outline" data-testid={`badge-custom-visual-${mapping.id}`}>
                                Custom
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" data-testid={`button-mapping-actions-${mapping.id}`}>
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={() => handleEditMapping(mapping)}
                                  data-testid={`button-edit-mapping-${mapping.id}`}
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  Edit
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    if (confirm("Delete this visual mapping?")) {
                                      deleteMappingMutation.mutate(mapping.id);
                                    }
                                  }}
                                  className="text-destructive"
                                  data-testid={`button-delete-mapping-${mapping.id}`}
                                >
                                  <Trash2 className="mr-2 h-4 w-4" />
                                  Delete
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0 pb-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Palette className="h-5 w-5" />
                  Theme Definitions
                </CardTitle>
                <CardDescription>
                  Manage Power BI theme definitions for consistent styling
                </CardDescription>
              </div>
              <Dialog open={isCreateThemeOpen} onOpenChange={setIsCreateThemeOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline" data-testid="button-add-theme">
                    <Plus className="mr-2 h-4 w-4" />
                    Create Theme
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Create Theme Definition</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 pt-4">
                    <div className="space-y-2">
                      <Label>Theme Name</Label>
                      <Input
                        data-testid="input-theme-name"
                        value={newTheme.name}
                        onChange={(e) => setNewTheme({ ...newTheme, name: e.target.value })}
                        placeholder="e.g., Corporate Blue"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Primary Color</Label>
                        <div className="flex gap-2">
                          <Input
                            data-testid="input-primary-color"
                            type="color"
                            value={newTheme.primaryColor}
                            onChange={(e) => setNewTheme({ ...newTheme, primaryColor: e.target.value })}
                            className="w-12 p-1 h-9"
                          />
                          <Input
                            value={newTheme.primaryColor}
                            onChange={(e) => setNewTheme({ ...newTheme, primaryColor: e.target.value })}
                            placeholder="#2563eb"
                            className="flex-1"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label>Font Family</Label>
                        <Input
                          data-testid="input-font-family"
                          value={newTheme.fontFamily}
                          onChange={(e) => setNewTheme({ ...newTheme, fontFamily: e.target.value })}
                          placeholder="Segoe UI"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>Secondary Colors (comma-separated hex)</Label>
                      <Input
                        data-testid="input-secondary-colors"
                        value={newTheme.secondaryColors}
                        onChange={(e) => setNewTheme({ ...newTheme, secondaryColors: e.target.value })}
                        placeholder="#3b82f6, #1d4ed8, #93c5fd"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Chart Colors (comma-separated hex)</Label>
                      <Input
                        data-testid="input-chart-colors"
                        value={newTheme.chartColors}
                        onChange={(e) => setNewTheme({ ...newTheme, chartColors: e.target.value })}
                        placeholder="#2563eb, #16a34a, #dc2626, #9333ea"
                      />
                    </div>
                    <Button
                      className="w-full"
                      onClick={() => createThemeMutation.mutate(newTheme)}
                      disabled={!newTheme.name || createThemeMutation.isPending}
                      data-testid="button-create-theme"
                    >
                      {createThemeMutation.isPending ? "Creating..." : "Create Theme"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </CardHeader>
            <CardContent>
              {themesLoading ? (
                <div className="space-y-3">
                  {[...Array(2)].map((_, i) => (
                    <Skeleton key={i} className="h-16 w-full" />
                  ))}
                </div>
              ) : !themes?.length ? (
                <div className="text-center py-8 text-muted-foreground">
                  No themes defined. Create a theme to get started.
                </div>
              ) : (
                <div className="space-y-3">
                  {themes.map((theme) => (
                    <div
                      key={theme.id}
                      className="flex items-center justify-between p-4 border rounded-lg"
                      data-testid={`card-theme-${theme.id}`}
                    >
                      <div className="flex items-center gap-4">
                        <div
                          className="w-10 h-10 rounded-md border"
                          style={{ backgroundColor: theme.primaryColor || "#2563eb" }}
                        />
                        <div>
                          <h4 className="font-medium">{theme.name}</h4>
                          <p className="text-sm text-muted-foreground">
                            {theme.fontFamily || "Default"} • {theme.chartColors?.length || 0} chart colors
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => exportThemeMutation.mutate(theme.id)}
                          disabled={exportThemeMutation.isPending}
                          data-testid={`button-export-theme-${theme.id}`}
                        >
                          <Download className="mr-2 h-4 w-4" />
                          Export JSON
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            if (confirm("Delete this theme?")) {
                              deleteThemeMutation.mutate(theme.id);
                            }
                          }}
                          data-testid={`button-delete-theme-${theme.id}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
