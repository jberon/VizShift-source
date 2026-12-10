import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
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
  Database,
  GitBranch,
  Code2,
  FileCode,
  Layers,
  ArrowRight,
  CheckCircle,
  Download,
  RefreshCw,
  FolderTree,
  Zap,
  FileText,
  Box,
  Play,
  Terminal,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

interface DbtModel {
  name: string;
  type: "staging" | "intermediate" | "mart";
  sourceTable: string;
  columns: string[];
  dependencies: string[];
  sql: string;
  description: string;
}

interface DbtSource {
  name: string;
  database: string;
  schema: string;
  tables: { name: string; columns: string[] }[];
}

interface QlikTransformation {
  scriptSection: string;
  operation: string;
  sourceTable: string;
  targetTable: string;
  logic: string;
  convertedSql: string;
  status: "converted" | "manual-review" | "pending";
}

const generateDbtProject = (jobs: ConversionJob[], seed: number) => {
  const random = seededRandom(seed);
  
  const sources: DbtSource[] = [
    {
      name: "hospital_core",
      database: "analytics_warehouse",
      schema: "raw",
      tables: [
        { name: "patients", columns: ["patient_id", "name", "dob", "admission_date", "department_id"] },
        { name: "encounters", columns: ["encounter_id", "patient_id", "encounter_date", "provider_id", "diagnosis_code"] },
        { name: "providers", columns: ["provider_id", "name", "specialty", "department_id"] },
        { name: "departments", columns: ["department_id", "name", "cost_center", "manager_id"] },
      ]
    },
    {
      name: "claims_data",
      database: "analytics_warehouse", 
      schema: "raw",
      tables: [
        { name: "claims", columns: ["claim_id", "patient_id", "service_date", "amount", "payer_id", "status"] },
        { name: "payers", columns: ["payer_id", "name", "type", "contract_start"] },
        { name: "payments", columns: ["payment_id", "claim_id", "amount", "payment_date", "method"] },
      ]
    },
    {
      name: "quality_metrics",
      database: "analytics_warehouse",
      schema: "raw",
      tables: [
        { name: "quality_scores", columns: ["score_id", "department_id", "metric_type", "score", "measurement_date"] },
        { name: "satisfaction_surveys", columns: ["survey_id", "patient_id", "score", "comments", "survey_date"] },
      ]
    }
  ];

  const models: DbtModel[] = [
    {
      name: "stg_patients",
      type: "staging",
      sourceTable: "patients",
      columns: ["patient_id", "patient_name", "date_of_birth", "admission_date", "department_id"],
      dependencies: [],
      description: "Staged patient data with standardized column names",
      sql: `SELECT
    patient_id,
    name AS patient_name,
    dob AS date_of_birth,
    admission_date,
    department_id
FROM {{ source('hospital_core', 'patients') }}
WHERE patient_id IS NOT NULL`
    },
    {
      name: "stg_encounters",
      type: "staging",
      sourceTable: "encounters",
      columns: ["encounter_id", "patient_id", "encounter_date", "provider_id", "diagnosis_code"],
      dependencies: [],
      description: "Staged encounter data",
      sql: `SELECT
    encounter_id,
    patient_id,
    encounter_date,
    provider_id,
    diagnosis_code
FROM {{ source('hospital_core', 'encounters') }}`
    },
    {
      name: "stg_claims",
      type: "staging",
      sourceTable: "claims",
      columns: ["claim_id", "patient_id", "service_date", "claim_amount", "payer_id", "claim_status"],
      dependencies: [],
      description: "Staged claims with renamed columns",
      sql: `SELECT
    claim_id,
    patient_id,
    service_date,
    amount AS claim_amount,
    payer_id,
    status AS claim_status
FROM {{ source('claims_data', 'claims') }}`
    },
    {
      name: "int_patient_encounters",
      type: "intermediate",
      sourceTable: "patients + encounters",
      columns: ["patient_id", "patient_name", "encounter_id", "encounter_date", "diagnosis_code"],
      dependencies: ["stg_patients", "stg_encounters"],
      description: "Patient encounters joined with patient info",
      sql: `SELECT
    p.patient_id,
    p.patient_name,
    e.encounter_id,
    e.encounter_date,
    e.diagnosis_code
FROM {{ ref('stg_patients') }} p
LEFT JOIN {{ ref('stg_encounters') }} e
    ON p.patient_id = e.patient_id`
    },
    {
      name: "int_claims_payments",
      type: "intermediate",
      sourceTable: "claims + payments",
      columns: ["claim_id", "patient_id", "claim_amount", "total_paid", "outstanding_balance"],
      dependencies: ["stg_claims"],
      description: "Claims with payment aggregations",
      sql: `WITH payments AS (
    SELECT
        claim_id,
        SUM(amount) AS total_paid
    FROM {{ source('claims_data', 'payments') }}
    GROUP BY claim_id
)
SELECT
    c.claim_id,
    c.patient_id,
    c.claim_amount,
    COALESCE(p.total_paid, 0) AS total_paid,
    c.claim_amount - COALESCE(p.total_paid, 0) AS outstanding_balance
FROM {{ ref('stg_claims') }} c
LEFT JOIN payments p ON c.claim_id = p.claim_id`
    },
    {
      name: "mart_patient_summary",
      type: "mart",
      sourceTable: "multiple",
      columns: ["patient_id", "patient_name", "total_encounters", "total_claims", "total_paid", "avg_claim_amount"],
      dependencies: ["int_patient_encounters", "int_claims_payments"],
      description: "Patient-level summary metrics",
      sql: `SELECT
    pe.patient_id,
    pe.patient_name,
    COUNT(DISTINCT pe.encounter_id) AS total_encounters,
    COUNT(DISTINCT cp.claim_id) AS total_claims,
    SUM(cp.total_paid) AS total_paid,
    AVG(cp.claim_amount) AS avg_claim_amount
FROM {{ ref('int_patient_encounters') }} pe
LEFT JOIN {{ ref('int_claims_payments') }} cp
    ON pe.patient_id = cp.patient_id
GROUP BY pe.patient_id, pe.patient_name`
    },
    {
      name: "mart_department_metrics",
      type: "mart",
      sourceTable: "multiple",
      columns: ["department_id", "department_name", "patient_count", "encounter_count", "avg_quality_score"],
      dependencies: ["stg_patients", "stg_encounters"],
      description: "Department-level performance metrics",
      sql: `SELECT
    d.department_id,
    d.name AS department_name,
    COUNT(DISTINCT p.patient_id) AS patient_count,
    COUNT(DISTINCT e.encounter_id) AS encounter_count,
    AVG(q.score) AS avg_quality_score
FROM {{ source('hospital_core', 'departments') }} d
LEFT JOIN {{ ref('stg_patients') }} p ON d.department_id = p.department_id
LEFT JOIN {{ ref('stg_encounters') }} e ON p.patient_id = e.patient_id
LEFT JOIN {{ source('quality_metrics', 'quality_scores') }} q ON d.department_id = q.department_id
GROUP BY d.department_id, d.name`
    }
  ];

  const transformations: QlikTransformation[] = [
    {
      scriptSection: "Main",
      operation: "LOAD",
      sourceTable: "Patients.qvd",
      targetTable: "Patients",
      logic: "LOAD PatientID, Name, DOB, AdmissionDate, DeptID FROM Patients.qvd (qvd);",
      convertedSql: "SELECT patient_id, name, dob, admission_date, department_id FROM raw.patients",
      status: "converted"
    },
    {
      scriptSection: "Main",
      operation: "JOIN",
      sourceTable: "Encounters.qvd",
      targetTable: "PatientEncounters",
      logic: "JOIN (Patients) LOAD * FROM Encounters.qvd (qvd);",
      convertedSql: "LEFT JOIN encounters ON patients.patient_id = encounters.patient_id",
      status: "converted"
    },
    {
      scriptSection: "Transformations",
      operation: "Resident Load",
      sourceTable: "Claims",
      targetTable: "ClaimsSummary",
      logic: "ClaimsSummary: LOAD PatientID, Sum(Amount) as TotalClaims RESIDENT Claims GROUP BY PatientID;",
      convertedSql: "SELECT patient_id, SUM(amount) AS total_claims FROM claims GROUP BY patient_id",
      status: "converted"
    },
    {
      scriptSection: "Calculations",
      operation: "ApplyMap",
      sourceTable: "DepartmentMap",
      targetTable: "PatientsDept",
      logic: "ApplyMap('DeptMap', DeptID, 'Unknown') as DepartmentName",
      convertedSql: "COALESCE(d.name, 'Unknown') AS department_name -- Requires LEFT JOIN to departments",
      status: "manual-review"
    },
    {
      scriptSection: "Set Analysis",
      operation: "Set Expression",
      sourceTable: "Claims",
      targetTable: "CurrentYearClaims",
      logic: "Sum({<Year={$(=Max(Year))}>} Amount)",
      convertedSql: "SUM(CASE WHEN YEAR(service_date) = (SELECT MAX(YEAR(service_date)) FROM claims) THEN amount ELSE 0 END)",
      status: "converted"
    },
    {
      scriptSection: "Calendar",
      operation: "Master Calendar",
      sourceTable: "Dates",
      targetTable: "MasterCalendar",
      logic: "AUTOGENERATE 365 with Date(), Year(), Month(), etc.",
      convertedSql: "-- Use dbt date_spine macro or pre-built calendar table",
      status: "manual-review"
    }
  ];

  const conversionRate = Math.round(transformations.filter(t => t.status === "converted").length / transformations.length * 100);

  return { sources, models, transformations, conversionRate };
};

export default function DbtConversion() {
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedModel, setSelectedModel] = useState<string>("");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <GitBranch className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">ETL/dbt Conversion Engine</h1>
            <p className="text-muted-foreground">Transform Qlik load scripts into dbt projects with SQL</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <GitBranch className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see how Qlik load scripts are automatically transformed into dbt projects with clean, standardized SQL code.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const { sources, models, transformations, conversionRate } = generateDbtProject(jobs, 67890);
  const selectedModelData = models.find(m => m.name === selectedModel) || models[0];
  
  const stagingModels = models.filter(m => m.type === "staging");
  const intermediateModels = models.filter(m => m.type === "intermediate");
  const martModels = models.filter(m => m.type === "mart");
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <GitBranch className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">ETL/dbt Conversion Engine</h1>
            <p className="text-muted-foreground">Transform Qlik load scripts into dbt projects with SQL</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" data-testid="button-run-conversion">
            <Play className="h-4 w-4 mr-2" />
            Run Conversion
          </Button>
          <Button variant="outline" size="sm" data-testid="button-export-dbt">
            <Download className="h-4 w-4 mr-2" />
            Export dbt Project
          </Button>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Conversion Rate</p>
                <p className="text-3xl font-bold text-green-600" data-testid="text-conversion-rate">{conversionRate}%</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <Zap className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">dbt Models</p>
                <p className="text-3xl font-bold" data-testid="text-total-models">{models.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <Layers className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Data Sources</p>
                <p className="text-3xl font-bold">{sources.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Database className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Transformations</p>
                <p className="text-3xl font-bold">{transformations.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-purple-500/10 flex items-center justify-center">
                <Code2 className="h-6 w-6 text-purple-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Manual Review</p>
                <p className="text-3xl font-bold text-amber-600">{transformations.filter(t => t.status === "manual-review").length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-amber-500/10 flex items-center justify-center">
                <FileText className="h-6 w-6 text-amber-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Project Overview</TabsTrigger>
          <TabsTrigger value="models" data-testid="tab-models">dbt Models</TabsTrigger>
          <TabsTrigger value="transformations" data-testid="tab-transformations">Transformations</TabsTrigger>
          <TabsTrigger value="lineage" data-testid="tab-lineage">Data Lineage</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderTree className="h-5 w-5" />
                  dbt Project Structure
                </CardTitle>
                <CardDescription>Generated project directory layout</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="font-mono text-sm space-y-1 bg-muted/50 p-4 rounded-lg">
                  <div className="flex items-center gap-2">
                    <FolderTree className="h-4 w-4 text-blue-500" />
                    <span className="font-semibold">vizshift_migration/</span>
                  </div>
                  <div className="pl-6 space-y-1">
                    <div className="text-muted-foreground">├── dbt_project.yml</div>
                    <div className="text-muted-foreground">├── profiles.yml</div>
                    <div className="flex items-center gap-1">
                      <span>├── models/</span>
                    </div>
                    <div className="pl-4 space-y-1">
                      <div className="text-green-600">│   ├── staging/</div>
                      <div className="pl-4 text-muted-foreground">
                        {stagingModels.map(m => (
                          <div key={m.name}>│   │   ├── {m.name}.sql</div>
                        ))}
                      </div>
                      <div className="text-blue-600">│   ├── intermediate/</div>
                      <div className="pl-4 text-muted-foreground">
                        {intermediateModels.map(m => (
                          <div key={m.name}>│   │   ├── {m.name}.sql</div>
                        ))}
                      </div>
                      <div className="text-purple-600">│   └── marts/</div>
                      <div className="pl-4 text-muted-foreground">
                        {martModels.map(m => (
                          <div key={m.name}>│       ├── {m.name}.sql</div>
                        ))}
                      </div>
                    </div>
                    <div>├── sources/</div>
                    <div className="pl-4 text-muted-foreground">
                      {sources.map(s => (
                        <div key={s.name}>│   ├── {s.name}.yml</div>
                      ))}
                    </div>
                    <div>├── macros/</div>
                    <div className="pl-4 text-muted-foreground">│   └── qlik_functions.sql</div>
                    <div>└── tests/</div>
                    <div className="pl-4 text-muted-foreground">    └── schema_tests.yml</div>
                  </div>
                </div>
              </CardContent>
            </Card>
            
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5" />
                  Data Sources
                </CardTitle>
                <CardDescription>Source systems configured in dbt</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {sources.map(source => (
                  <div key={source.name} className="border rounded-lg p-4">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <Database className="h-4 w-4 text-primary" />
                        <span className="font-semibold">{source.name}</span>
                      </div>
                      <Badge variant="outline">{source.tables.length} tables</Badge>
                    </div>
                    <div className="text-sm text-muted-foreground mb-2">
                      {source.database}.{source.schema}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {source.tables.map(t => (
                        <Badge key={t.name} variant="secondary" className="text-xs">{t.name}</Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
          
          <Card>
            <CardHeader>
              <CardTitle>Conversion Progress</CardTitle>
              <CardDescription>Status of Qlik to dbt transformation</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Overall Conversion</span>
                  <span className="text-green-600 font-semibold">{conversionRate}%</span>
                </div>
                <Progress value={conversionRate} className="h-3" />
                
                <div className="grid grid-cols-3 gap-4 mt-4">
                  <div className="text-center p-4 bg-green-500/10 rounded-lg">
                    <div className="text-2xl font-bold text-green-600">
                      {transformations.filter(t => t.status === "converted").length}
                    </div>
                    <div className="text-sm text-muted-foreground">Auto-Converted</div>
                  </div>
                  <div className="text-center p-4 bg-amber-500/10 rounded-lg">
                    <div className="text-2xl font-bold text-amber-600">
                      {transformations.filter(t => t.status === "manual-review").length}
                    </div>
                    <div className="text-sm text-muted-foreground">Manual Review</div>
                  </div>
                  <div className="text-center p-4 bg-muted rounded-lg">
                    <div className="text-2xl font-bold">
                      {transformations.filter(t => t.status === "pending").length}
                    </div>
                    <div className="text-sm text-muted-foreground">Pending</div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="models" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Box className="h-4 w-4 text-green-600" />
                  Staging Models
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {stagingModels.map(model => (
                  <Button
                    key={model.name}
                    variant={selectedModel === model.name ? "default" : "outline"}
                    className="w-full justify-start text-left"
                    onClick={() => setSelectedModel(model.name)}
                    data-testid={`button-model-${model.name}`}
                  >
                    <FileCode className="h-4 w-4 mr-2" />
                    {model.name}
                  </Button>
                ))}
              </CardContent>
            </Card>
            
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Box className="h-4 w-4 text-blue-600" />
                  Intermediate Models
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {intermediateModels.map(model => (
                  <Button
                    key={model.name}
                    variant={selectedModel === model.name ? "default" : "outline"}
                    className="w-full justify-start text-left"
                    onClick={() => setSelectedModel(model.name)}
                    data-testid={`button-model-${model.name}`}
                  >
                    <FileCode className="h-4 w-4 mr-2" />
                    {model.name}
                  </Button>
                ))}
              </CardContent>
            </Card>
            
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Box className="h-4 w-4 text-purple-600" />
                  Mart Models
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {martModels.map(model => (
                  <Button
                    key={model.name}
                    variant={selectedModel === model.name ? "default" : "outline"}
                    className="w-full justify-start text-left"
                    onClick={() => setSelectedModel(model.name)}
                    data-testid={`button-model-${model.name}`}
                  >
                    <FileCode className="h-4 w-4 mr-2" />
                    {model.name}
                  </Button>
                ))}
              </CardContent>
            </Card>
          </div>
          
          {selectedModelData && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <FileCode className="h-5 w-5" />
                      {selectedModelData.name}.sql
                    </CardTitle>
                    <CardDescription>{selectedModelData.description}</CardDescription>
                  </div>
                  <Badge className={
                    selectedModelData.type === "staging" ? "bg-green-500/10 text-green-600" :
                    selectedModelData.type === "intermediate" ? "bg-blue-500/10 text-blue-600" :
                    "bg-purple-500/10 text-purple-600"
                  }>
                    {selectedModelData.type}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-4 text-sm text-muted-foreground">
                  <span>Source: <span className="text-foreground">{selectedModelData.sourceTable}</span></span>
                  {selectedModelData.dependencies.length > 0 && (
                    <span>Dependencies: {selectedModelData.dependencies.map(d => (
                      <Badge key={d} variant="outline" className="ml-1">{d}</Badge>
                    ))}</span>
                  )}
                </div>
                
                <div className="relative">
                  <div className="absolute top-2 right-2 flex items-center gap-2">
                    <Button variant="ghost" size="sm">
                      <Terminal className="h-4 w-4 mr-1" />
                      Copy
                    </Button>
                  </div>
                  <pre className="bg-slate-950 text-slate-50 p-4 rounded-lg overflow-x-auto text-sm font-mono">
                    <code>{selectedModelData.sql}</code>
                  </pre>
                </div>
                
                <div>
                  <h4 className="font-medium mb-2">Output Columns</h4>
                  <div className="flex flex-wrap gap-2">
                    {selectedModelData.columns.map(col => (
                      <Badge key={col} variant="secondary">{col}</Badge>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
        
        <TabsContent value="transformations" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Qlik Script Transformations</CardTitle>
              <CardDescription>Original Qlik logic converted to SQL</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Section</TableHead>
                    <TableHead>Operation</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead className="w-[300px]">Converted SQL</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transformations.map((t, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium">{t.scriptSection}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{t.operation}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{t.sourceTable}</TableCell>
                      <TableCell>{t.targetTable}</TableCell>
                      <TableCell>
                        <code className="text-xs bg-muted px-2 py-1 rounded">{t.convertedSql.substring(0, 50)}...</code>
                      </TableCell>
                      <TableCell>
                        {t.status === "converted" ? (
                          <Badge className="bg-green-500/10 text-green-600">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Converted
                          </Badge>
                        ) : t.status === "manual-review" ? (
                          <Badge className="bg-amber-500/10 text-amber-600">Manual Review</Badge>
                        ) : (
                          <Badge variant="secondary">Pending</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="lineage" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>dbt Data Lineage</CardTitle>
              <CardDescription>Visual representation of model dependencies</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-center py-8">
                <div className="flex items-center gap-8">
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-center text-muted-foreground mb-4">Sources</div>
                    {sources.map(s => (
                      <div key={s.name} className="px-4 py-2 bg-slate-200 dark:bg-slate-800 rounded-lg text-sm font-medium">
                        {s.name}
                      </div>
                    ))}
                  </div>
                  
                  <ArrowRight className="h-6 w-6 text-muted-foreground" />
                  
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-center text-green-600 mb-4">Staging</div>
                    {stagingModels.map(m => (
                      <div key={m.name} className="px-4 py-2 bg-green-100 dark:bg-green-900/30 rounded-lg text-sm font-medium border border-green-200 dark:border-green-800">
                        {m.name}
                      </div>
                    ))}
                  </div>
                  
                  <ArrowRight className="h-6 w-6 text-muted-foreground" />
                  
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-center text-blue-600 mb-4">Intermediate</div>
                    {intermediateModels.map(m => (
                      <div key={m.name} className="px-4 py-2 bg-blue-100 dark:bg-blue-900/30 rounded-lg text-sm font-medium border border-blue-200 dark:border-blue-800">
                        {m.name}
                      </div>
                    ))}
                  </div>
                  
                  <ArrowRight className="h-6 w-6 text-muted-foreground" />
                  
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-center text-purple-600 mb-4">Marts</div>
                    {martModels.map(m => (
                      <div key={m.name} className="px-4 py-2 bg-purple-100 dark:bg-purple-900/30 rounded-lg text-sm font-medium border border-purple-200 dark:border-purple-800">
                        {m.name}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
