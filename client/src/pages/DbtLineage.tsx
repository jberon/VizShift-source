import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  GitBranch,
  Database,
  FileCode,
  Box,
  ArrowRight,
  ArrowDown,
  Layers,
  CheckCircle,
  AlertTriangle,
  Clock,
  Code2,
  Table,
  Filter,
  Eye,
  Download,
  RefreshCw,
  Expand,
  ZoomIn,
  ZoomOut,
  Move,
} from "lucide-react";

interface DbtNode {
  id: string;
  name: string;
  type: "source" | "staging" | "intermediate" | "mart" | "exposure";
  schema: string;
  materialized: "view" | "table" | "incremental" | "ephemeral";
  description: string;
  columns: number;
  tests: number;
  testsPassing: number;
  upstream: string[];
  downstream: string[];
  tags: string[];
  lastRun?: string;
  runTime?: string;
}

const dbtNodes: DbtNode[] = [
  {
    id: "src_patients",
    name: "src_patients",
    type: "source",
    schema: "raw",
    materialized: "view",
    description: "Raw patient data from EHR system",
    columns: 24,
    tests: 5,
    testsPassing: 5,
    upstream: [],
    downstream: ["stg_patients"],
    tags: ["pii", "compliance"],
    lastRun: "2 hours ago",
    runTime: "1.2s",
  },
  {
    id: "src_encounters",
    name: "src_encounters",
    type: "source",
    schema: "raw",
    materialized: "view",
    description: "Raw encounter/visit data",
    columns: 18,
    tests: 4,
    testsPassing: 4,
    upstream: [],
    downstream: ["stg_encounters"],
    tags: ["clinical"],
    lastRun: "2 hours ago",
    runTime: "0.8s",
  },
  {
    id: "src_claims",
    name: "src_claims",
    type: "source",
    schema: "raw",
    materialized: "view",
    description: "Raw claims data from billing system",
    columns: 32,
    tests: 6,
    testsPassing: 5,
    upstream: [],
    downstream: ["stg_claims"],
    tags: ["financial"],
    lastRun: "2 hours ago",
    runTime: "2.1s",
  },
  {
    id: "stg_patients",
    name: "stg_patients",
    type: "staging",
    schema: "staging",
    materialized: "view",
    description: "Cleaned and standardized patient records",
    columns: 20,
    tests: 8,
    testsPassing: 8,
    upstream: ["src_patients"],
    downstream: ["int_patient_encounters", "mart_patient_360"],
    tags: ["pii", "compliance"],
    lastRun: "2 hours ago",
    runTime: "3.4s",
  },
  {
    id: "stg_encounters",
    name: "stg_encounters",
    type: "staging",
    schema: "staging",
    materialized: "view",
    description: "Cleaned encounter records with standardized codes",
    columns: 15,
    tests: 6,
    testsPassing: 6,
    upstream: ["src_encounters"],
    downstream: ["int_patient_encounters", "mart_clinical_quality"],
    tags: ["clinical"],
    lastRun: "2 hours ago",
    runTime: "2.8s",
  },
  {
    id: "stg_claims",
    name: "stg_claims",
    type: "staging",
    schema: "staging",
    materialized: "view",
    description: "Standardized claims with validated amounts",
    columns: 28,
    tests: 10,
    testsPassing: 9,
    upstream: ["src_claims"],
    downstream: ["int_revenue_cycle", "mart_financial"],
    tags: ["financial"],
    lastRun: "2 hours ago",
    runTime: "4.2s",
  },
  {
    id: "int_patient_encounters",
    name: "int_patient_encounters",
    type: "intermediate",
    schema: "intermediate",
    materialized: "table",
    description: "Patient-encounter grain with joined demographics",
    columns: 35,
    tests: 12,
    testsPassing: 12,
    upstream: ["stg_patients", "stg_encounters"],
    downstream: ["mart_patient_360", "mart_clinical_quality"],
    tags: ["core"],
    lastRun: "2 hours ago",
    runTime: "8.5s",
  },
  {
    id: "int_revenue_cycle",
    name: "int_revenue_cycle",
    type: "intermediate",
    schema: "intermediate",
    materialized: "table",
    description: "Revenue cycle metrics with claim status",
    columns: 22,
    tests: 8,
    testsPassing: 8,
    upstream: ["stg_claims"],
    downstream: ["mart_financial"],
    tags: ["financial"],
    lastRun: "2 hours ago",
    runTime: "6.3s",
  },
  {
    id: "mart_patient_360",
    name: "mart_patient_360",
    type: "mart",
    schema: "marts",
    materialized: "incremental",
    description: "Complete patient view for Power BI dashboards",
    columns: 45,
    tests: 15,
    testsPassing: 15,
    upstream: ["stg_patients", "int_patient_encounters"],
    downstream: ["exp_patient_dashboard"],
    tags: ["bi", "core"],
    lastRun: "1 hour ago",
    runTime: "12.4s",
  },
  {
    id: "mart_clinical_quality",
    name: "mart_clinical_quality",
    type: "mart",
    schema: "marts",
    materialized: "incremental",
    description: "Clinical quality measures for reporting",
    columns: 38,
    tests: 20,
    testsPassing: 19,
    upstream: ["stg_encounters", "int_patient_encounters"],
    downstream: ["exp_quality_dashboard"],
    tags: ["bi", "quality"],
    lastRun: "1 hour ago",
    runTime: "15.2s",
  },
  {
    id: "mart_financial",
    name: "mart_financial",
    type: "mart",
    schema: "marts",
    materialized: "incremental",
    description: "Financial metrics and KPIs",
    columns: 42,
    tests: 18,
    testsPassing: 18,
    upstream: ["int_revenue_cycle"],
    downstream: ["exp_finance_dashboard"],
    tags: ["bi", "financial"],
    lastRun: "1 hour ago",
    runTime: "10.8s",
  },
  {
    id: "exp_patient_dashboard",
    name: "Patient 360 Dashboard",
    type: "exposure",
    schema: "power_bi",
    materialized: "view",
    description: "Power BI Patient 360 Dashboard",
    columns: 0,
    tests: 0,
    testsPassing: 0,
    upstream: ["mart_patient_360"],
    downstream: [],
    tags: ["power_bi"],
  },
  {
    id: "exp_quality_dashboard",
    name: "Clinical Quality Dashboard",
    type: "exposure",
    schema: "power_bi",
    materialized: "view",
    description: "Power BI Clinical Quality Metrics",
    columns: 0,
    tests: 0,
    testsPassing: 0,
    upstream: ["mart_clinical_quality"],
    downstream: [],
    tags: ["power_bi"],
  },
  {
    id: "exp_finance_dashboard",
    name: "Financial Analytics Dashboard",
    type: "exposure",
    schema: "power_bi",
    materialized: "view",
    description: "Power BI Financial Analytics",
    columns: 0,
    tests: 0,
    testsPassing: 0,
    upstream: ["mart_financial"],
    downstream: [],
    tags: ["power_bi"],
  },
];

function getNodeColor(type: DbtNode["type"]) {
  switch (type) {
    case "source": return "bg-blue-500/10 border-blue-500/30 text-blue-600";
    case "staging": return "bg-yellow-500/10 border-yellow-500/30 text-yellow-600";
    case "intermediate": return "bg-purple-500/10 border-purple-500/30 text-purple-600";
    case "mart": return "bg-green-500/10 border-green-500/30 text-green-600";
    case "exposure": return "bg-red-500/10 border-red-500/30 text-red-600";
  }
}

function getNodeIcon(type: DbtNode["type"]) {
  switch (type) {
    case "source": return Database;
    case "staging": return Filter;
    case "intermediate": return Layers;
    case "mart": return Box;
    case "exposure": return Eye;
  }
}

export default function DbtLineage() {
  const { isDemoMode } = useDemoMode();
  const [selectedNode, setSelectedNode] = useState<DbtNode | null>(null);
  const [selectedProject, setSelectedProject] = useState("healthcare_analytics");

  const nodesByType = {
    source: dbtNodes.filter((n) => n.type === "source"),
    staging: dbtNodes.filter((n) => n.type === "staging"),
    intermediate: dbtNodes.filter((n) => n.type === "intermediate"),
    mart: dbtNodes.filter((n) => n.type === "mart"),
    exposure: dbtNodes.filter((n) => n.type === "exposure"),
  };

  const totalTests = dbtNodes.reduce((acc, n) => acc + n.tests, 0);
  const passingTests = dbtNodes.reduce((acc, n) => acc + n.testsPassing, 0);

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <GitBranch className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>dbt Lineage Viewer</CardTitle>
            <CardDescription>
              Enable Demo Mode to visualize dbt project dependencies and data lineage from source to exposure.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Explore your converted ETL transformations as dbt models with interactive lineage graphs, test status, and documentation.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <GitBranch className="w-6 h-6 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">dbt Lineage Viewer</h1>
            <p className="text-muted-foreground">Visualize data transformations from source to Power BI</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Select value={selectedProject} onValueChange={setSelectedProject}>
            <SelectTrigger className="w-[200px]" data-testid="select-project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="healthcare_analytics">Healthcare Analytics</SelectItem>
              <SelectItem value="finance_reporting">Finance Reporting</SelectItem>
              <SelectItem value="operations_metrics">Operations Metrics</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" data-testid="btn-refresh">
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Database className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{dbtNodes.length}</p>
                <p className="text-xs text-muted-foreground">Total Models</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <CheckCircle className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{passingTests}/{totalTests}</p>
                <p className="text-xs text-muted-foreground">Tests Passing</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <Layers className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{nodesByType.mart.length}</p>
                <p className="text-xs text-muted-foreground">Data Marts</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <Eye className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{nodesByType.exposure.length}</p>
                <p className="text-xs text-muted-foreground">Power BI Reports</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="graph">
        <TabsList>
          <TabsTrigger value="graph" data-testid="tab-graph">
            <GitBranch className="w-4 h-4 mr-2" />
            Lineage Graph
          </TabsTrigger>
          <TabsTrigger value="models" data-testid="tab-models">
            <Table className="w-4 h-4 mr-2" />
            Model List
          </TabsTrigger>
          <TabsTrigger value="sql" data-testid="tab-sql">
            <Code2 className="w-4 h-4 mr-2" />
            SQL Preview
          </TabsTrigger>
        </TabsList>

        <TabsContent value="graph" className="mt-4">
          <Card>
            <CardHeader className="pb-2 border-b">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded bg-blue-500" />
                    <span className="text-xs">Source</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded bg-yellow-500" />
                    <span className="text-xs">Staging</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded bg-purple-500" />
                    <span className="text-xs">Intermediate</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded bg-green-500" />
                    <span className="text-xs">Mart</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded bg-red-500" />
                    <span className="text-xs">Exposure</span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="btn-zoom-out">
                    <ZoomOut className="w-4 h-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="btn-zoom-in">
                    <ZoomIn className="w-4 h-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="btn-expand">
                    <Expand className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-6">
              <div className="flex justify-between items-start gap-4 overflow-x-auto pb-4">
                {(["source", "staging", "intermediate", "mart", "exposure"] as const).map((type) => (
                  <div key={type} className="flex flex-col items-center min-w-[180px]">
                    <div className="text-xs font-medium text-muted-foreground mb-3 uppercase">
                      {type}
                    </div>
                    <div className="space-y-3">
                      {nodesByType[type].map((node) => {
                        const NodeIcon = getNodeIcon(node.type);
                        const isSelected = selectedNode?.id === node.id;
                        return (
                          <div
                            key={node.id}
                            className={`p-3 rounded-lg border-2 cursor-pointer transition-all ${getNodeColor(node.type)} ${isSelected ? "ring-2 ring-primary ring-offset-2" : ""}`}
                            onClick={() => setSelectedNode(node)}
                            data-testid={`node-${node.id}`}
                          >
                            <div className="flex items-center gap-2 mb-1">
                              <NodeIcon className="w-4 h-4" />
                              <span className="font-medium text-sm">{node.name}</span>
                            </div>
                            {node.type !== "exposure" && (
                              <div className="flex items-center gap-2 text-xs opacity-80">
                                <span>{node.columns} cols</span>
                                <span>|</span>
                                <span className={node.testsPassing === node.tests ? "text-green-600" : "text-yellow-600"}>
                                  {node.testsPassing}/{node.tests} tests
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {type !== "exposure" && (
                      <ArrowRight className="w-6 h-6 text-muted-foreground mt-4 rotate-0 hidden lg:block" />
                    )}
                  </div>
                ))}
              </div>

              {selectedNode && (
                <Card className="mt-6">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {(() => {
                          const NodeIcon = getNodeIcon(selectedNode.type);
                          return <NodeIcon className="w-5 h-5" />;
                        })()}
                        <CardTitle className="text-lg">{selectedNode.name}</CardTitle>
                        <Badge variant="outline">{selectedNode.type}</Badge>
                        <Badge variant="outline">{selectedNode.materialized}</Badge>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => setSelectedNode(null)} data-testid="btn-close-node">
                        Close
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground mb-4">{selectedNode.description}</p>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-xs text-muted-foreground">Schema</p>
                        <p className="font-medium">{selectedNode.schema}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Columns</p>
                        <p className="font-medium">{selectedNode.columns}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Tests</p>
                        <p className="font-medium">{selectedNode.testsPassing}/{selectedNode.tests} passing</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Last Run</p>
                        <p className="font-medium">{selectedNode.lastRun || "N/A"}</p>
                      </div>
                    </div>
                    {selectedNode.upstream.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs text-muted-foreground mb-2">Upstream Dependencies</p>
                        <div className="flex flex-wrap gap-2">
                          {selectedNode.upstream.map((up) => (
                            <Badge key={up} variant="outline">{up}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedNode.downstream.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs text-muted-foreground mb-2">Downstream Dependents</p>
                        <div className="flex flex-wrap gap-2">
                          {selectedNode.downstream.map((down) => (
                            <Badge key={down} variant="outline">{down}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-4">
                      <p className="text-xs text-muted-foreground mb-2">Tags</p>
                      <div className="flex flex-wrap gap-2">
                        {selectedNode.tags.map((tag) => (
                          <Badge key={tag} variant="secondary">{tag}</Badge>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="models" className="mt-4">
          <Card>
            <CardContent className="p-0">
              <table className="w-full">
                <thead className="border-b">
                  <tr className="text-left text-sm text-muted-foreground">
                    <th className="p-4">Model</th>
                    <th className="p-4">Type</th>
                    <th className="p-4">Schema</th>
                    <th className="p-4">Materialized</th>
                    <th className="p-4">Columns</th>
                    <th className="p-4">Tests</th>
                    <th className="p-4">Last Run</th>
                  </tr>
                </thead>
                <tbody>
                  {dbtNodes.map((node) => {
                    const NodeIcon = getNodeIcon(node.type);
                    return (
                      <tr key={node.id} className="border-b hover:bg-muted/50 cursor-pointer" onClick={() => setSelectedNode(node)} data-testid={`node-row-${node.id}`}>
                        <td className="p-4">
                          <div className="flex items-center gap-2">
                            <NodeIcon className="w-4 h-4 text-muted-foreground" />
                            <span className="font-medium">{node.name}</span>
                          </div>
                        </td>
                        <td className="p-4">
                          <Badge variant="outline" className={getNodeColor(node.type)}>
                            {node.type}
                          </Badge>
                        </td>
                        <td className="p-4 text-muted-foreground">{node.schema}</td>
                        <td className="p-4 text-muted-foreground">{node.materialized}</td>
                        <td className="p-4">{node.columns}</td>
                        <td className="p-4">
                          <div className="flex items-center gap-1">
                            {node.testsPassing === node.tests ? (
                              <CheckCircle className="w-4 h-4 text-green-500" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 text-yellow-500" />
                            )}
                            <span>{node.testsPassing}/{node.tests}</span>
                          </div>
                        </td>
                        <td className="p-4 text-muted-foreground">{node.lastRun || "-"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sql" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">SQL Preview - mart_patient_360</CardTitle>
              <CardDescription>Generated SQL from Qlik load script conversion</CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="p-4 bg-muted rounded-lg overflow-x-auto text-sm font-mono">
{`-- mart_patient_360.sql
-- Converted from: Patient360.qvw
-- Original Qlik expressions converted to SQL

{{ config(
    materialized='incremental',
    unique_key='patient_id',
    incremental_strategy='merge'
) }}

WITH patient_base AS (
    SELECT
        patient_id,
        first_name,
        last_name,
        date_of_birth,
        gender,
        primary_insurance,
        created_at
    FROM {{ ref('stg_patients') }}
),

encounter_agg AS (
    SELECT
        patient_id,
        COUNT(*) as total_encounters,
        COUNT(DISTINCT provider_id) as unique_providers,
        MAX(encounter_date) as last_visit_date,
        SUM(CASE WHEN encounter_type = 'INPATIENT' THEN 1 ELSE 0 END) as inpatient_count,
        SUM(CASE WHEN encounter_type = 'OUTPATIENT' THEN 1 ELSE 0 END) as outpatient_count
    FROM {{ ref('int_patient_encounters') }}
    GROUP BY patient_id
)

SELECT
    pb.*,
    ea.total_encounters,
    ea.unique_providers,
    ea.last_visit_date,
    ea.inpatient_count,
    ea.outpatient_count,
    -- Risk score calculation (converted from Qlik expression)
    CASE
        WHEN ea.inpatient_count >= 3 THEN 'High'
        WHEN ea.total_encounters >= 10 THEN 'Medium'
        ELSE 'Low'
    END as risk_category
FROM patient_base pb
LEFT JOIN encounter_agg ea ON pb.patient_id = ea.patient_id

{% if is_incremental() %}
WHERE pb.created_at > (SELECT MAX(created_at) FROM {{ this }})
{% endif %}`}
              </pre>
              <div className="flex items-center gap-2 mt-4">
                <Button variant="outline" data-testid="btn-copy-sql">
                  <FileCode className="w-4 h-4 mr-2" />
                  Copy SQL
                </Button>
                <Button variant="outline" data-testid="btn-download-sql">
                  <Download className="w-4 h-4 mr-2" />
                  Download
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
