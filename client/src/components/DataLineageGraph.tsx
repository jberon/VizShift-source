import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Database, ArrowRight, LayoutDashboard, FileText } from "lucide-react";

interface LineageNode {
  id: string;
  name: string;
  type: "source" | "dashboard" | "output";
}

interface LineageEdge {
  from: string;
  to: string;
}

interface DataLineageGraphProps {
  dataSources: Array<{ id: string; name: string; type: string }>;
  dashboards: Array<{ id: string; name: string; department?: string | null }>;
  dependencies: Array<{ dataSourceId: string; jobId: string }>;
}

export function DataLineageGraph({ dataSources, dashboards, dependencies }: DataLineageGraphProps) {
  const { nodes, edges, columns } = useMemo(() => {
    const sourceNodes: LineageNode[] = dataSources.map((s) => ({
      id: `source-${s.id}`,
      name: s.name,
      type: "source" as const,
    }));

    const dashboardNodes: LineageNode[] = dashboards.map((d) => ({
      id: `dashboard-${d.id}`,
      name: d.name,
      type: "dashboard" as const,
    }));

    const outputNodes: LineageNode[] = dashboards.map((d) => ({
      id: `output-${d.id}`,
      name: `${d.name} (PBIX)`,
      type: "output" as const,
    }));

    const lineageEdges: LineageEdge[] = [];
    
    dependencies.forEach((dep) => {
      lineageEdges.push({
        from: `source-${dep.dataSourceId}`,
        to: `dashboard-${dep.jobId}`,
      });
    });

    dashboards.forEach((d) => {
      lineageEdges.push({
        from: `dashboard-${d.id}`,
        to: `output-${d.id}`,
      });
    });

    return {
      nodes: [...sourceNodes, ...dashboardNodes, ...outputNodes],
      edges: lineageEdges,
      columns: {
        sources: sourceNodes,
        dashboards: dashboardNodes,
        outputs: outputNodes,
      },
    };
  }, [dataSources, dashboards, dependencies]);

  const getConnectedNodes = (nodeId: string) => {
    return edges.filter((e) => e.from === nodeId || e.to === nodeId);
  };

  if (dataSources.length === 0 || dashboards.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-5 w-5" />
            Data Lineage
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-center py-8 text-muted-foreground">
            Add data sources and dashboards to view lineage visualization.
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="h-5 w-5" />
          Data Lineage Visualization
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex gap-8 overflow-x-auto pb-4" data-testid="data-lineage-graph">
          <div className="flex-1 min-w-48">
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <Database className="h-4 w-4 text-blue-500" />
              Data Sources
            </h4>
            <div className="space-y-2">
              {columns.sources.slice(0, 8).map((node) => (
                <div
                  key={node.id}
                  className="flex items-center gap-2 p-2 rounded-md bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800"
                  data-testid={`lineage-node-${node.id}`}
                >
                  <Database className="h-4 w-4 text-blue-500 shrink-0" />
                  <span className="text-sm truncate">{node.name}</span>
                  <Badge variant="outline" className="ml-auto shrink-0 text-xs">
                    {getConnectedNodes(node.id).length}
                  </Badge>
                </div>
              ))}
              {columns.sources.length > 8 && (
                <div className="text-xs text-muted-foreground text-center">
                  +{columns.sources.length - 8} more sources
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center">
            <ArrowRight className="h-6 w-6 text-muted-foreground" />
          </div>

          <div className="flex-1 min-w-48">
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <LayoutDashboard className="h-4 w-4 text-green-500" />
              Qlik Dashboards
            </h4>
            <div className="space-y-2">
              {columns.dashboards.slice(0, 8).map((node) => (
                <div
                  key={node.id}
                  className="flex items-center gap-2 p-2 rounded-md bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800"
                  data-testid={`lineage-node-${node.id}`}
                >
                  <LayoutDashboard className="h-4 w-4 text-green-500 shrink-0" />
                  <span className="text-sm truncate">{node.name}</span>
                </div>
              ))}
              {columns.dashboards.length > 8 && (
                <div className="text-xs text-muted-foreground text-center">
                  +{columns.dashboards.length - 8} more dashboards
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center">
            <ArrowRight className="h-6 w-6 text-muted-foreground" />
          </div>

          <div className="flex-1 min-w-48">
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <FileText className="h-4 w-4 text-purple-500" />
              Power BI Output
            </h4>
            <div className="space-y-2">
              {columns.outputs.slice(0, 8).map((node) => (
                <div
                  key={node.id}
                  className="flex items-center gap-2 p-2 rounded-md bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800"
                  data-testid={`lineage-node-${node.id}`}
                >
                  <FileText className="h-4 w-4 text-purple-500 shrink-0" />
                  <span className="text-sm truncate">{node.name}</span>
                </div>
              ))}
              {columns.outputs.length > 8 && (
                <div className="text-xs text-muted-foreground text-center">
                  +{columns.outputs.length - 8} more outputs
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t">
          <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded bg-blue-500" />
              <span>{dataSources.length} Data Sources</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded bg-green-500" />
              <span>{dashboards.length} Qlik Dashboards</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded bg-purple-500" />
              <span>{dashboards.length} Power BI Outputs</span>
            </div>
            <div className="flex items-center gap-2">
              <ArrowRight className="h-3 w-3" />
              <span>{dependencies.length} Dependencies</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
