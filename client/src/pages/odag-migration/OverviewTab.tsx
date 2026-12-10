import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Database,
  Zap,
  Cloud,
  Filter,
  Search,
  HardDrive,
  ArrowLeftRight,
  ChevronRight,
  Box,
  Activity,
  Play,
  Target,
  BarChart3,
  Shield,
  Workflow,
  Server,
  Timer,
} from "lucide-react";

export function OverviewTab() {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2" data-testid="text-odag-title">
            <Database className="h-5 w-5 text-primary" />
            Understanding On-Demand App Generation (ODAG)
          </CardTitle>
          <CardDescription>
            ODAG is a Qlik Sense feature designed for handling large data volumes through selection-based extraction
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-6 md:grid-cols-3">
            <div className="flex flex-col gap-3 p-4 border rounded-lg">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                  <Filter className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold">On-Demand App Generation</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                ODAG allows users to make selections in a "Selection App" and dynamically generate a "Template App" 
                populated only with the filtered data subset, enabling detailed analysis without loading entire datasets.
              </p>
            </div>
            <div className="flex flex-col gap-3 p-4 border rounded-lg">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-2/10">
                  <Search className="h-5 w-5 text-chart-2" />
                </div>
                <h3 className="font-semibold">Selection-Based Extraction</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                Users filter data through selections in a summary view, then ODAG uses those selections 
                as parameters to extract only matching records from the underlying data sources.
              </p>
            </div>
            <div className="flex flex-col gap-3 p-4 border rounded-lg">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-3/10">
                  <HardDrive className="h-5 w-5 text-chart-3" />
                </div>
                <h3 className="font-semibold">Large Data Volume Handling</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                Instead of loading billions of rows into memory, ODAG creates focused apps with 
                manageable data volumes based on row estimation thresholds configured by administrators.
              </p>
            </div>
          </div>

          <Separator />

          <div>
            <h3 className="font-semibold mb-4 flex items-center gap-2">
              <ArrowLeftRight className="h-5 w-5" />
              ODAG Architecture Comparison
            </h3>
            <div className="grid gap-6 md:grid-cols-2">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Qlik ODAG Architecture</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3 font-mono text-sm">
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Box className="h-4 w-4" />
                      <span>Selection App (Aggregated Data)</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Filter className="h-4 w-4" />
                      <span>User Makes Selections</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Activity className="h-4 w-4" />
                      <span>Row Estimation Check</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-primary/10 rounded border border-primary">
                      <Play className="h-4 w-4 text-primary" />
                      <span className="text-primary">Generate Template App</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Database className="h-4 w-4" />
                      <span>Load Selected Data Subset</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Power BI Equivalent Architecture</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3 font-mono text-sm">
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <BarChart3 className="h-4 w-4" />
                      <span>Summary Dashboard (Aggregations)</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Filter className="h-4 w-4" />
                      <span>User Applies Filters/Slicers</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Zap className="h-4 w-4" />
                      <span>DirectQuery Optimization</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-primary/10 rounded border border-primary">
                      <Target className="h-4 w-4 text-primary" />
                      <span className="text-primary">Drill-Through to Detail</span>
                    </div>
                    <div className="flex justify-center">
                      <ChevronRight className="h-4 w-4 rotate-90" />
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Cloud className="h-4 w-4" />
                      <span>Live Query to Source</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            Key Migration Considerations
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <h4 className="font-semibold flex items-center gap-2">
                <Workflow className="h-4 w-4" />
                Query Folding
              </h4>
              <p className="text-sm text-muted-foreground">
                Ensure Power Query transformations fold back to the source database for optimal performance. 
                Avoid steps that break query folding.
              </p>
            </div>
            <div className="space-y-2">
              <h4 className="font-semibold flex items-center gap-2">
                <Server className="h-4 w-4" />
                Gateway Requirements
              </h4>
              <p className="text-sm text-muted-foreground">
                On-premises data sources require On-premises Data Gateway. Size appropriately 
                and consider clustering for high availability.
              </p>
            </div>
            <div className="space-y-2">
              <h4 className="font-semibold flex items-center gap-2">
                <Timer className="h-4 w-4" />
                Caching Strategies
              </h4>
              <p className="text-sm text-muted-foreground">
                Use Import mode for dimensions, aggregation tables for common queries, 
                and Premium features for enhanced caching.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
