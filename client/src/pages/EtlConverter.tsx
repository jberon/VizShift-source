import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { EtlConversionResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  Code2, 
  ArrowRight, 
  Copy, 
  Download, 
  Play,
  FileCode,
  Database,
  CheckCircle2,
  AlertCircle,
  Folder,
  File,
  RefreshCw
} from "lucide-react";

type ConversionResult = EtlConversionResult;

const qlikToSqlMappings: { qlik: string; sql: string; notes: string }[] = [
  { qlik: "LOAD", sql: "SELECT ... FROM", notes: "Qlik LOAD becomes SQL SELECT" },
  { qlik: "RESIDENT", sql: "FROM temp_table", notes: "Resident load becomes temp table reference" },
  { qlik: "WHERE Exists()", sql: "WHERE EXISTS (SELECT 1 FROM ...)", notes: "Exists function to SQL subquery" },
  { qlik: "Concatenate", sql: "UNION ALL", notes: "Concatenate tables using UNION ALL" },
  { qlik: "Join", sql: "JOIN", notes: "Qlik Join to SQL JOIN" },
  { qlik: "Left Join", sql: "LEFT JOIN", notes: "Direct mapping to LEFT JOIN" },
  { qlik: "ApplyMap", sql: "LEFT JOIN + COALESCE", notes: "Mapping table lookup pattern" },
  { qlik: "If()", sql: "CASE WHEN ... THEN ... ELSE ... END", notes: "Conditional logic" },
  { qlik: "Pick()", sql: "CASE expression", notes: "Index-based selection" },
  { qlik: "Match()", sql: "CASE WHEN field IN (...)", notes: "Value matching" },
  { qlik: "Dual()", sql: "value AS display_name", notes: "Dual values become aliases" },
  { qlik: "Date#()", sql: "CAST(... AS DATE) / TO_DATE()", notes: "Date parsing" },
  { qlik: "Num#()", sql: "CAST(... AS NUMERIC)", notes: "Number parsing" },
  { qlik: "Text()", sql: "CAST(... AS VARCHAR)", notes: "Text conversion" },
  { qlik: "Aggr()", sql: "Subquery with GROUP BY", notes: "Aggregation in context" },
  { qlik: "Only()", sql: "MAX() or MIN()", notes: "Single value aggregation" },
  { qlik: "FirstSortedValue()", sql: "Window function with ROW_NUMBER()", notes: "Ranked value selection" },
  { qlik: "RangeSum()", sql: "SUM() OVER (ORDER BY ...)", notes: "Running sum window function" },
  { qlik: "Previous()", sql: "LAG()", notes: "Previous row value" },
  { qlik: "Peek()", sql: "LAG() or variable", notes: "Row reference from previous load" },
  { qlik: "RowNo()", sql: "ROW_NUMBER() OVER ()", notes: "Row numbering" },
  { qlik: "AutoNumber()", sql: "ROW_NUMBER() or DENSE_RANK()", notes: "Unique integer assignment" },
  { qlik: "Interval#()", sql: "DATEDIFF() / TIMESTAMPDIFF()", notes: "Interval parsing" },
  { qlik: "Floor()", sql: "FLOOR()", notes: "Direct mapping" },
  { qlik: "Ceil()", sql: "CEIL()", notes: "Direct mapping" },
  { qlik: "Round()", sql: "ROUND()", notes: "Direct mapping" },
  { qlik: "Upper()", sql: "UPPER()", notes: "Direct mapping" },
  { qlik: "Lower()", sql: "LOWER()", notes: "Direct mapping" },
  { qlik: "Trim()", sql: "TRIM()", notes: "Direct mapping" },
  { qlik: "Left()", sql: "LEFT() or SUBSTRING()", notes: "String extraction" },
  { qlik: "Right()", sql: "RIGHT() or SUBSTRING()", notes: "String extraction" },
  { qlik: "Mid()", sql: "SUBSTRING()", notes: "String extraction" },
  { qlik: "Len()", sql: "LENGTH() or LEN()", notes: "String length" },
  { qlik: "SubField()", sql: "SPLIT_PART() or STRING_SPLIT()", notes: "Delimiter-based extraction" },
  { qlik: "Replace()", sql: "REPLACE()", notes: "Direct mapping" },
  { qlik: "PurgeChar()", sql: "REGEXP_REPLACE()", notes: "Character removal" },
  { qlik: "KeepChar()", sql: "REGEXP_REPLACE() inverse", notes: "Keep only specified characters" },
  { qlik: "Hash128()", sql: "MD5() or SHA1()", notes: "Hash function" },
  { qlik: "Today()", sql: "CURRENT_DATE", notes: "Current date" },
  { qlik: "Now()", sql: "CURRENT_TIMESTAMP", notes: "Current datetime" },
  { qlik: "Year()", sql: "EXTRACT(YEAR FROM ...)", notes: "Year extraction" },
  { qlik: "Month()", sql: "EXTRACT(MONTH FROM ...)", notes: "Month extraction" },
  { qlik: "Day()", sql: "EXTRACT(DAY FROM ...)", notes: "Day extraction" },
  { qlik: "WeekDay()", sql: "EXTRACT(DOW FROM ...)", notes: "Day of week" },
  { qlik: "MonthStart()", sql: "DATE_TRUNC('month', ...)", notes: "Start of month" },
  { qlik: "YearStart()", sql: "DATE_TRUNC('year', ...)", notes: "Start of year" },
  { qlik: "AddMonths()", sql: "DATEADD(MONTH, n, date)", notes: "Add months to date" },
  { qlik: "MakeDate()", sql: "DATE(year, month, day)", notes: "Construct date" }
];

const sampleQlikScript = `// Sample Qlik Load Script
LET vToday = Today();
LET vThreshold = 1000;

// Load customer data
Customers:
LOAD
    CustomerID,
    CustomerName,
    Upper(Region) as Region,
    Date#(SignupDate, 'YYYY-MM-DD') as SignupDate,
    If(Revenue > $(vThreshold), 'High', 'Low') as CustomerTier
FROM [lib://DataSource/customers.csv]
(txt, utf8, embedded labels, delimiter is ',');

// Load orders with mapping
OrderStatusMap:
Mapping LOAD * Inline [
StatusCode, StatusName
1, Pending
2, Shipped
3, Delivered
4, Cancelled
];

Orders:
LOAD
    OrderID,
    CustomerID,
    OrderDate,
    Amount,
    ApplyMap('OrderStatusMap', StatusCode, 'Unknown') as OrderStatus
FROM [lib://DataSource/orders.qvd]
(qvd)
WHERE Exists(CustomerID);

// Aggregate by customer
CustomerSummary:
LOAD
    CustomerID,
    Sum(Amount) as TotalOrders,
    Count(OrderID) as OrderCount
RESIDENT Orders
GROUP BY CustomerID;`;

export default function EtlConverter() {
  const [qlikScript, setQlikScript] = useState(sampleQlikScript);
  const [targetDialect, setTargetDialect] = useState("postgresql");
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);
  const { toast } = useToast();

  const convertMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/etl-conversion", { script: qlikScript, targetDialect });
      return (await res.json()) as ConversionResult;
    },
    onSuccess: (data) => {
      setConversionResult(data);
      toast({ title: "Conversion complete", description: `${data.mappings.length} pattern(s) mapped` });
    },
    onError: (e: Error) => toast({ title: "Conversion failed", description: e.message, variant: "destructive" }),
  });

  const convertScript = () => convertMutation.mutate();
  const isConverting = convertMutation.isPending;

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const downloadFile = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Code2 className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">ETL Script Converter</h1>
          <Badge variant="default" className="bg-green-600">Vortex Parity</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik load scripts to SQL and dbt models for Microsoft Fabric deployment
        </p>
      </div>

      {/* Function Mapping Reference */}
      <Card className="mb-6">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Function Mapping Reference</CardTitle>
            <Badge variant="outline">{qlikToSqlMappings.length} mappings</Badge>
          </div>
          <CardDescription>Qlik functions automatically converted to SQL equivalents</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-h-48 overflow-y-auto">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2">
              {qlikToSqlMappings.slice(0, 24).map((mapping, idx) => (
                <div 
                  key={idx} 
                  className="text-xs p-2 bg-muted rounded border"
                  title={`${mapping.qlik} → ${mapping.sql}: ${mapping.notes}`}
                  data-testid={`mapping-${idx}`}
                >
                  <span className="font-mono text-blue-600">{mapping.qlik}</span>
                  <ArrowRight className="h-3 w-3 inline mx-1" />
                  <span className="font-mono text-green-600">{mapping.sql.split('(')[0]}</span>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Input Panel */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <FileCode className="h-5 w-5" />
                Qlik Load Script
              </CardTitle>
              <Select value={targetDialect} onValueChange={setTargetDialect}>
                <SelectTrigger className="w-40" data-testid="select-dialect">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="postgresql">PostgreSQL</SelectItem>
                  <SelectItem value="tsql">T-SQL (Fabric)</SelectItem>
                  <SelectItem value="sparksql">Spark SQL</SelectItem>
                  <SelectItem value="snowflake">Snowflake</SelectItem>
                  <SelectItem value="bigquery">BigQuery</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            <Textarea 
              className="font-mono text-sm h-96 resize-none"
              value={qlikScript}
              onChange={(e) => setQlikScript(e.target.value)}
              placeholder="Paste your Qlik load script here..."
              data-testid="input-qlik-script"
            />
            <div className="flex gap-2 mt-4">
              <Button 
                onClick={convertScript} 
                disabled={isConverting || !qlikScript.trim()}
                className="flex-1"
                data-testid="btn-convert"
              >
                {isConverting ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Converting...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Convert to SQL & dbt
                  </>
                )}
              </Button>
              <Button 
                variant="outline" 
                onClick={() => setQlikScript(sampleQlikScript)}
                data-testid="btn-load-sample"
              >
                Load Sample
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Output Panel */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5" />
              Converted Output
            </CardTitle>
          </CardHeader>
          <CardContent>
            {conversionResult ? (
              <Tabs defaultValue="sql">
                <TabsList className="mb-4" data-testid="tabs-output">
                  <TabsTrigger value="sql" data-testid="tab-sql">SQL</TabsTrigger>
                  <TabsTrigger value="dbt" data-testid="tab-dbt">dbt Models</TabsTrigger>
                  <TabsTrigger value="mappings" data-testid="tab-mappings">Mappings</TabsTrigger>
                </TabsList>

                <TabsContent value="sql">
                  <div className="relative">
                    <Textarea 
                      className="font-mono text-sm h-80 resize-none"
                      value={conversionResult.sql}
                      readOnly
                      data-testid="output-sql"
                    />
                    <div className="absolute top-2 right-2 flex gap-1">
                      <Button 
                        size="icon" 
                        variant="ghost"
                        onClick={() => copyToClipboard(conversionResult.sql)}
                        data-testid="btn-copy-sql"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button 
                        size="icon" 
                        variant="ghost"
                        onClick={() => downloadFile(conversionResult.sql, 'converted.sql')}
                        data-testid="btn-download-sql"
                      >
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="dbt">
                  <div className="relative">
                    <Textarea 
                      className="font-mono text-sm h-80 resize-none"
                      value={conversionResult.dbt}
                      readOnly
                      data-testid="output-dbt"
                    />
                    <div className="absolute top-2 right-2 flex gap-1">
                      <Button 
                        size="icon" 
                        variant="ghost"
                        onClick={() => copyToClipboard(conversionResult.dbt)}
                        data-testid="btn-copy-dbt"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button 
                        size="icon" 
                        variant="ghost"
                        onClick={() => downloadFile(conversionResult.dbt, 'dbt_models.sql')}
                        data-testid="btn-download-dbt"
                      >
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="mappings">
                  <div className="h-80 overflow-y-auto space-y-2">
                    {conversionResult.mappings.map((mapping, idx) => (
                      <div key={idx} className="p-3 border rounded-lg" data-testid={`conversion-mapping-${idx}`}>
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-600 mt-1 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="font-mono text-xs text-blue-600 truncate">{mapping.qlik}</div>
                            <ArrowRight className="h-3 w-3 my-1" />
                            <div className="font-mono text-xs text-green-600 truncate">{mapping.sql}</div>
                            <div className="text-xs text-muted-foreground mt-1">{mapping.notes}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </TabsContent>
              </Tabs>
            ) : (
              <div className="h-80 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <Code2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>Paste a Qlik script and click Convert</p>
                  <p className="text-sm">to see SQL and dbt output</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Warnings */}
      {conversionResult && conversionResult.warnings.length > 0 && (
        <Card className="mb-6 border-yellow-200 bg-yellow-50 dark:bg-yellow-950/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-yellow-600" />
              Conversion Notes
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1">
              {conversionResult.warnings.map((warning, idx) => (
                <li key={idx} className="text-sm flex items-center gap-2" data-testid={`warning-${idx}`}>
                  <span className="w-1.5 h-1.5 bg-yellow-600 rounded-full" />
                  {warning}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* dbt Project Structure */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Folder className="h-5 w-5" />
            Generated dbt Project Structure
          </CardTitle>
          <CardDescription>Recommended folder structure for your Fabric dbt project</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="font-mono text-sm bg-muted p-4 rounded-lg">
            <div className="flex items-center gap-2" data-testid="folder-root">
              <Folder className="h-4 w-4 text-yellow-600" />
              <span>qlik_migration_project/</span>
            </div>
            <div className="ml-6 space-y-1 mt-2">
              <div className="flex items-center gap-2">
                <File className="h-4 w-4 text-gray-500" />
                <span>dbt_project.yml</span>
              </div>
              <div className="flex items-center gap-2">
                <Folder className="h-4 w-4 text-yellow-600" />
                <span>models/</span>
              </div>
              <div className="ml-6 space-y-1">
                <div className="flex items-center gap-2">
                  <Folder className="h-4 w-4 text-blue-600" />
                  <span>staging/</span>
                  <Badge variant="outline" className="text-xs">Cleaned source data</Badge>
                </div>
                <div className="ml-6 space-y-1">
                  <div className="flex items-center gap-2">
                    <File className="h-4 w-4 text-green-600" />
                    <span>stg_customers.sql</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <File className="h-4 w-4 text-green-600" />
                    <span>stg_orders.sql</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Folder className="h-4 w-4 text-purple-600" />
                  <span>intermediate/</span>
                  <Badge variant="outline" className="text-xs">Business logic</Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Folder className="h-4 w-4 text-orange-600" />
                  <span>marts/</span>
                  <Badge variant="outline" className="text-xs">Final tables</Badge>
                </div>
                <div className="ml-6 space-y-1">
                  <div className="flex items-center gap-2">
                    <File className="h-4 w-4 text-green-600" />
                    <span>customer_summary.sql</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Folder className="h-4 w-4 text-yellow-600" />
                <span>tests/</span>
              </div>
              <div className="flex items-center gap-2">
                <Folder className="h-4 w-4 text-yellow-600" />
                <span>macros/</span>
              </div>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" data-testid="btn-download-project">
              <Download className="h-4 w-4 mr-2" />
              Download dbt Project
            </Button>
            <Button variant="outline" data-testid="btn-deploy-fabric">
              Deploy to Fabric
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
