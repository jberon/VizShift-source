import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CheckCircle2, AlertTriangle, BarChart3, Wrench } from "lucide-react";
import type { ConversionReport } from "@shared/schema";

type VisualSummary = NonNullable<ConversionReport["visualSummary"]>;
type VisualOutcome = VisualSummary["outcomes"][number];

interface VisualFidelityPanelProps {
  visualSummary: VisualSummary | undefined;
}

const QLIK_CHART_LABEL: Record<string, string> = {
  bar_chart: "Bar chart",
  line_chart: "Line chart",
  combo_chart: "Combo chart",
  pie_chart: "Pie chart",
  scatter_chart: "Scatter chart",
  treemap: "Treemap",
  pivot_table: "Pivot table",
  straight_table: "Table",
  kpi: "KPI",
  gauge: "Gauge",
  text_object: "Text & image",
  list_box: "List box",
  filter_pane: "Filter pane",
  button: "Button",
  container: "Container",
  map: "Map",
  waterfall: "Waterfall",
  boxplot: "Box plot",
  distribution_plot: "Distribution plot",
  histogram: "Histogram",
  mekko_chart: "Mekko chart",
  custom_extension: "Custom extension",
};

const PBI_VISUAL_LABEL: Record<string, string> = {
  clusteredColumnChart: "Clustered column",
  clusteredBarChart: "Clustered bar",
  stackedColumnChart: "Stacked column",
  stackedBarChart: "Stacked bar",
  lineChart: "Line",
  areaChart: "Area",
  lineStackedColumnComboChart: "Line + column combo",
  pieChart: "Pie",
  donutChart: "Donut",
  scatterChart: "Scatter",
  treemap: "Treemap",
  table: "Table",
  matrix: "Matrix",
  card: "Card",
  gauge: "Gauge",
  textbox: "Text box",
  slicer: "Slicer",
  shape: "Shape (placeholder)",
  azureMap: "Azure Map",
  filledMap: "Filled map",
  waterfallChart: "Waterfall",
  ribbon: "Ribbon",
  funnel: "Funnel",
  decompositionTree: "Decomposition tree",
  keyInfluencers: "Key influencers",
  customVisual: "Custom visual",
  multiRowCard: "Multi-row card",
};

function qlikLabel(kind: string): string {
  return QLIK_CHART_LABEL[kind] ?? kind;
}

function pbiLabel(kind: string): string {
  return PBI_VISUAL_LABEL[kind] ?? kind;
}

function reasonLabel(reason: string | undefined): string {
  if (!reason) return "Manual rebuild required in Power BI Desktop";
  const map: Record<string, string> = {
    qlik_button_no_powerbi_equivalent: "Qlik button — no Power BI equivalent; rebuild as bookmark/action",
    qlik_container_requires_layout_rebuild: "Qlik container — Power BI uses pages/tabs; rebuild layout",
    qlik_map_requires_geo_metadata_extraction: "Map — requires geo metadata; rebind in Power BI Desktop",
    powerbi_waterfall_needs_explicit_breakdown_dim: "Waterfall — needs explicit breakdown dimension",
    powerbi_box_whisker_in_preview_only: "Box plot — Power BI preview visual only",
    no_powerbi_native_equivalent: "No native Power BI equivalent — use a custom visual",
    powerbi_histogram_requires_custom_visual: "Histogram — requires a custom visual",
    qlik_extension_requires_manual_rebuild: "Qlik extension — manual rebuild required",
    qlik_chart_type_not_yet_mapped: "Chart type not yet auto-translated",
    qlik_chart_type_not_supported: "Chart type not supported",
  };
  return map[reason] ?? reason;
}

function noteLabel(note: string): string {
  const map: Record<string, string> = {
    no_measures_bound: "No measures bound in source",
    no_dimensions_bound: "No dimensions bound in source",
    combo_chart_missing_secondary_measure: "Combo chart missing secondary measure",
    conditional_formatting_annotation_only: "Conditional formatting preserved as annotation only",
  };
  return map[note] ?? note;
}

function groupBySheet(outcomes: VisualOutcome[]): Map<string, VisualOutcome[]> {
  const out = new Map<string, VisualOutcome[]>();
  for (const o of outcomes) {
    const arr = out.get(o.sheetName) ?? [];
    arr.push(o);
    out.set(o.sheetName, arr);
  }
  return out;
}

export function VisualFidelityPanel({ visualSummary }: VisualFidelityPanelProps) {
  if (!visualSummary) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground" data-testid="text-visuals-unavailable">
          No Qlik sheets were extracted from this artifact, so no visual
          translation was attempted. The PBIX has a single empty Page 1 —
          analysts will rebuild charts manually in Power BI Desktop.
        </CardContent>
      </Card>
    );
  }

  const { counts, outcomes } = visualSummary;
  const translatedPct = counts.total > 0 ? Math.round((counts.translated / counts.total) * 100) : 0;
  const sheetGroups = groupBySheet(outcomes);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Visuals analyzed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold" data-testid="text-visuals-total">{counts.total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Auto-translated</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold text-accent" data-testid="text-visuals-translated">{counts.translated}</p>
              <span className="text-sm text-muted-foreground">({translatedPct}%)</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Needs manual rebuild</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-chart-4" data-testid="text-visuals-placeholder">{counts.placeholder}</p>
          </CardContent>
        </Card>
      </div>

      {counts.placeholder > 0 && (
        <Alert>
          <Wrench className="h-4 w-4" />
          <AlertTitle>Manual rebuild required</AlertTitle>
          <AlertDescription>
            {counts.placeholder} of {counts.total} visual{counts.total === 1 ? "" : "s"} could not be auto-translated.
            Each placeholder is positioned where the original Qlik chart sat so analysts know
            exactly where to rebuild in Power BI Desktop.
          </AlertDescription>
        </Alert>
      )}

      {Array.from(sheetGroups.entries()).map(([sheetName, sheetOutcomes]) => (
        <Card key={sheetName} data-testid={`card-sheet-${sheetName}`}>
          <CardHeader>
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BarChart3 className="h-4 w-4" />
              {sheetName}
              <Badge variant="outline" className="ml-2 text-xs">
                {sheetOutcomes.filter((o) => o.status === "translated").length} / {sheetOutcomes.length} translated
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Qlik chart</TableHead>
                  <TableHead>Power BI visual</TableHead>
                  <TableHead>Confidence</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sheetOutcomes.map((o) => (
                  <TableRow key={o.qlikObjectId} data-testid={`row-visual-${o.qlikObjectId}`}>
                    <TableCell className="text-sm">{o.title}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{qlikLabel(o.qlikChartType)}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{pbiLabel(o.powerbiVisualType)}</Badge>
                    </TableCell>
                    <TableCell className="text-sm font-mono">
                      {o.status === "translated" ? `${o.confidence}%` : "—"}
                    </TableCell>
                    <TableCell>
                      {o.status === "translated" ? (
                        <Badge className="bg-accent/10 text-accent border-accent/20" data-testid={`badge-visual-${o.qlikObjectId}`}>
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Translated
                        </Badge>
                      ) : (
                        <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20" data-testid={`badge-visual-${o.qlikObjectId}`}>
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Placeholder
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {o.status === "placeholder"
                        ? reasonLabel(o.reason)
                        : o.notes.length > 0
                        ? o.notes.map(noteLabel).join("; ")
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
