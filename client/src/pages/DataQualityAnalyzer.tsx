import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DataQualityReport } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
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
  CheckCircle,
  AlertTriangle,
  XCircle,
  Search,
  Download,
  Play,
  FileSpreadsheet,
  BarChart3,
  Shield,
  Zap,
  Clock,
  FileWarning,
  Layers,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { exportToHTML } from "@/lib/exportUtils";

interface DataSource {
  id: string;
  name: string;
  type: string;
  connection: string;
  tables: number;
  lastRefresh: string;
  qualityScore: number;
}

interface QualityIssue {
  id: string;
  sourceId: string;
  sourceName: string;
  table: string;
  column: string;
  issue: string;
  severity: "critical" | "warning" | "info";
  affectedRows: number;
  recommendation: string;
}

interface ValidationRule {
  id: string;
  name: string;
  description: string;
  category: string;
  status: "passed" | "failed" | "warning";
  details: string;
}

interface ColumnProfile {
  name: string;
  type: string;
  nullPercent: number;
  uniquePercent: number;
  minValue: string;
  maxValue: string;
  avgLength?: number;
  patterns?: string[];
}


const columnProfiles: ColumnProfile[] = [
  { name: "PatientID", type: "VARCHAR(20)", nullPercent: 0, uniquePercent: 100, minValue: "P-00001", maxValue: "P-99999", avgLength: 8 },
  { name: "FirstName", type: "VARCHAR(100)", nullPercent: 0.2, uniquePercent: 45, minValue: "Aaron", maxValue: "Zoe", avgLength: 7 },
  { name: "LastName", type: "VARCHAR(100)", nullPercent: 0.1, uniquePercent: 62, minValue: "Abbott", maxValue: "Zimmerman", avgLength: 8 },
  { name: "DateOfBirth", type: "DATE", nullPercent: 0.5, uniquePercent: 89, minValue: "1924-03-15", maxValue: "2024-12-01" },
  { name: "Email", type: "VARCHAR(255)", nullPercent: 12.3, uniquePercent: 98, minValue: "a@a.com", maxValue: "z@z.org", avgLength: 24 },
  { name: "PhoneNumber", type: "VARCHAR(20)", nullPercent: 8.7, uniquePercent: 95, minValue: "(201) 555-0001", maxValue: "(999) 999-9999", avgLength: 14, patterns: ["(###) ###-####", "###-###-####", "##########"] },
  { name: "ZipCode", type: "VARCHAR(10)", nullPercent: 3.2, uniquePercent: 15, minValue: "00501", maxValue: "99950", avgLength: 5 },
  { name: "InsuranceProvider", type: "VARCHAR(100)", nullPercent: 15.4, uniquePercent: 2, minValue: "Aetna", maxValue: "United Healthcare" },
];

function getScoreColor(score: number): string {
  if (score >= 80) return "text-green-600";
  if (score >= 60) return "text-yellow-600";
  return "text-red-500";
}

function getScoreBg(score: number): string {
  if (score >= 80) return "bg-green-100 dark:bg-green-900/30";
  if (score >= 60) return "bg-yellow-100 dark:bg-yellow-900/30";
  return "bg-red-100 dark:bg-red-900/30";
}

function getSeverityColor(severity: "critical" | "warning" | "info") {
  switch (severity) {
    case "critical": return "text-red-600 bg-red-100 dark:bg-red-900/30";
    case "warning": return "text-yellow-600 bg-yellow-100 dark:bg-yellow-900/30";
    case "info": return "text-blue-600 bg-blue-100 dark:bg-blue-900/30";
  }
}

function getStatusIcon(status: "passed" | "failed" | "warning") {
  switch (status) {
    case "passed": return <CheckCircle className="h-4 w-4 text-green-500" />;
    case "failed": return <XCircle className="h-4 w-4 text-red-500" />;
    case "warning": return <AlertTriangle className="h-4 w-4 text-yellow-500" />;
  }
}

export default function DataQualityAnalyzer() {
  const { isDemoMode } = useDemoMode();
  const { data: report, isLoading: reportLoading } = useQuery<DataQualityReport>({
    queryKey: ["/api/analytics/data-quality"],
  });
  const demoDataSources: DataSource[] = (report?.sources ?? []) as DataSource[];
  const demoIssues: QualityIssue[] = (report?.issues ?? []) as QualityIssue[];
  const validationRules: ValidationRule[] = (report?.validationRules ?? []) as ValidationRule[];
  void reportLoading;
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisComplete, setAnalysisComplete] = useState(true);

  const overallScore = demoDataSources.length === 0 ? 0 : Math.round(demoDataSources.reduce((a, b) => a + b.qualityScore, 0) / demoDataSources.length);
  const criticalIssues = demoIssues.filter(i => i.severity === "critical").length;
  const warningIssues = demoIssues.filter(i => i.severity === "warning").length;

  const handleRunAnalysis = () => {
    setIsAnalyzing(true);
    setAnalysisComplete(false);
    setTimeout(() => {
      setIsAnalyzing(false);
      setAnalysisComplete(true);
    }, 2000);
  };

  const handleExport = () => {
    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1000px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Data Quality Analysis Report</h1>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: ${overallScore >= 80 ? "#c6f6d5" : overallScore >= 60 ? "#fefcbf" : "#fed7d7"}; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: ${overallScore >= 80 ? "#276749" : overallScore >= 60 ? "#975a16" : "#c53030"};">${overallScore}%</div>
            <div style="color: #666;">Overall Quality Score</div>
          </div>
          <div style="background: #f0fff4; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #276749;">${demoDataSources.length}</div>
            <div style="color: #666;">Data Sources</div>
          </div>
          <div style="background: #fff5f5; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #c53030;">${criticalIssues}</div>
            <div style="color: #666;">Critical Issues</div>
          </div>
          <div style="background: #fffff0; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #975a16;">${warningIssues}</div>
            <div style="color: #666;">Warnings</div>
          </div>
        </div>

        <h2 style="color: #1a365d; margin-top: 40px;">Data Source Quality Scores</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Source Name</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Type</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Tables</th>
              <th style="padding: 12px; text-align: left; border-bottom: 2px solid #cbd5e0;">Quality Score</th>
            </tr>
          </thead>
          <tbody>
            ${demoDataSources.map(ds => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${ds.name}</td>
                <td style="padding: 12px;">${ds.type}</td>
                <td style="padding: 12px;">${ds.tables}</td>
                <td style="padding: 12px;"><span style="color: ${ds.qualityScore >= 80 ? "#276749" : ds.qualityScore >= 60 ? "#975a16" : "#c53030"}; font-weight: bold;">${ds.qualityScore}%</span></td>
              </tr>
            `).join("")}
          </tbody>
        </table>

        <h2 style="color: #1a365d; margin-top: 40px;">Critical Issues</h2>
        ${demoIssues.filter(i => i.severity === "critical").map(issue => `
          <div style="background: #fff5f5; padding: 15px; border-radius: 8px; margin: 10px 0; border-left: 4px solid #c53030;">
            <div style="font-weight: bold; color: #c53030;">${issue.issue}</div>
            <div style="color: #666; margin: 5px 0;">${issue.sourceName} > ${issue.table} > ${issue.column}</div>
            <div style="color: #666;">Affected: ${issue.affectedRows.toLocaleString()} rows</div>
            <div style="color: #2d3748; margin-top: 10px;"><strong>Recommendation:</strong> ${issue.recommendation}</div>
          </div>
        `).join("")}

        <div style="margin-top: 40px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "data-quality-report.html");
  };

  return (
    <div className="space-y-6">
      {isDemoMode && (
        <Alert className="border-amber-500/50 bg-amber-50 dark:bg-amber-950/20" data-testid="alert-demo-data">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle>Demo data — seeded data sources, not your real catalog</AlertTitle>
          <AlertDescription>
            The data sources, quality scores, and validation findings on this
            page come from the platform's seed file. They do <strong>not</strong>
            reflect any real scan of your environment. Connect this page
            to your live source registry (Qlik QMC export, Collibra, Purview)
            before treating any score here as a quality finding.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <Database className="h-8 w-8 text-primary" />
            Data Quality Analyzer
          </h1>
          <p className="text-muted-foreground mt-1">
            Analyze data sources for quality issues before migration
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={handleRunAnalysis}
            disabled={isAnalyzing}
            data-testid="button-run-analysis"
          >
            {isAnalyzing ? (
              <>
                <Search className="mr-2 h-4 w-4 animate-spin" />
                Analyzing...
              </>
            ) : (
              <>
                <Play className="mr-2 h-4 w-4" />
                Run Analysis
              </>
            )}
          </Button>
          <Button onClick={handleExport} data-testid="button-export-quality-report">
            <Download className="mr-2 h-4 w-4" />
            Export Report
          </Button>
        </div>
      </div>

      {analysisComplete && (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card data-testid="card-overall-score">
              <CardContent className="pt-6">
                <div className="flex items-center gap-4">
                  <div className={`flex h-14 w-14 items-center justify-center rounded-xl ${getScoreBg(overallScore)}`}>
                    <BarChart3 className={`h-7 w-7 ${getScoreColor(overallScore)}`} />
                  </div>
                  <div>
                    <div className={`text-3xl font-bold ${getScoreColor(overallScore)}`}>{overallScore}%</div>
                    <div className="text-sm text-muted-foreground">Overall Quality</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card data-testid="card-sources-count">
              <CardContent className="pt-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-blue-100 dark:bg-blue-900/30">
                    <Layers className="h-7 w-7 text-blue-600" />
                  </div>
                  <div>
                    <div className="text-3xl font-bold">{demoDataSources.length}</div>
                    <div className="text-sm text-muted-foreground">Data Sources</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card data-testid="card-critical-issues">
              <CardContent className="pt-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
                    <XCircle className="h-7 w-7 text-red-600" />
                  </div>
                  <div>
                    <div className="text-3xl font-bold text-red-600">{criticalIssues}</div>
                    <div className="text-sm text-muted-foreground">Critical Issues</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card data-testid="card-warnings">
              <CardContent className="pt-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-yellow-100 dark:bg-yellow-900/30">
                    <AlertTriangle className="h-7 w-7 text-yellow-600" />
                  </div>
                  <div>
                    <div className="text-3xl font-bold text-yellow-600">{warningIssues}</div>
                    <div className="text-sm text-muted-foreground">Warnings</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Tabs defaultValue="sources" className="space-y-4">
            <TabsList>
              <TabsTrigger value="sources" data-testid="tab-sources">
                <Layers className="mr-2 h-4 w-4" />
                Data Sources
              </TabsTrigger>
              <TabsTrigger value="issues" data-testid="tab-issues">
                <FileWarning className="mr-2 h-4 w-4" />
                Quality Issues
              </TabsTrigger>
              <TabsTrigger value="rules" data-testid="tab-rules">
                <Shield className="mr-2 h-4 w-4" />
                Validation Rules
              </TabsTrigger>
              <TabsTrigger value="profiling" data-testid="tab-profiling">
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                Data Profiling
              </TabsTrigger>
            </TabsList>

            <TabsContent value="sources">
              <Card>
                <CardHeader>
                  <CardTitle>Data Source Quality Scores</CardTitle>
                  <CardDescription>Quality assessment for each data source in your Qlik environment</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Source Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Connection</TableHead>
                        <TableHead>Tables</TableHead>
                        <TableHead>Last Refresh</TableHead>
                        <TableHead>Quality Score</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {demoDataSources.map((source) => (
                        <TableRow
                          key={source.id}
                          className="cursor-pointer hover-elevate"
                          onClick={() => setSelectedSource(source.id)}
                          data-testid={`source-row-${source.id}`}
                        >
                          <TableCell className="font-medium">{source.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{source.type}</Badge>
                          </TableCell>
                          <TableCell className="text-muted-foreground text-sm">{source.connection}</TableCell>
                          <TableCell>{source.tables}</TableCell>
                          <TableCell>{source.lastRefresh}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Progress value={source.qualityScore} className="w-20 h-2" />
                              <span className={`font-medium ${getScoreColor(source.qualityScore)}`}>
                                {source.qualityScore}%
                              </span>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="issues">
              <Card>
                <CardHeader>
                  <CardTitle>Data Quality Issues</CardTitle>
                  <CardDescription>Issues detected during analysis with remediation recommendations</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[500px]">
                    <div className="space-y-4">
                      {demoIssues.map((issue) => (
                        <div
                          key={issue.id}
                          className={`p-4 rounded-lg border ${
                            issue.severity === "critical"
                              ? "border-red-200 bg-red-50 dark:bg-red-950/20"
                              : issue.severity === "warning"
                              ? "border-yellow-200 bg-yellow-50 dark:bg-yellow-950/20"
                              : "border-blue-200 bg-blue-50 dark:bg-blue-950/20"
                          }`}
                          data-testid={`issue-${issue.id}`}
                        >
                          <div className="flex items-start justify-between">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <Badge className={getSeverityColor(issue.severity)}>
                                  {issue.severity.toUpperCase()}
                                </Badge>
                                <span className="font-medium">{issue.issue}</span>
                              </div>
                              <div className="text-sm text-muted-foreground">
                                {issue.sourceName} &gt; {issue.table} &gt; {issue.column}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-medium">{issue.affectedRows.toLocaleString()}</div>
                              <div className="text-xs text-muted-foreground">affected rows</div>
                            </div>
                          </div>
                          <div className="mt-3 flex items-start gap-2 p-3 bg-background rounded border">
                            <Zap className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                            <div className="text-sm">
                              <span className="font-medium">Recommendation:</span> {issue.recommendation}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="rules">
              <Card>
                <CardHeader>
                  <CardTitle>Validation Rules</CardTitle>
                  <CardDescription>Data validation rules applied during quality analysis</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Status</TableHead>
                        <TableHead>Rule Name</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Details</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {validationRules.map((rule) => (
                        <TableRow key={rule.id} data-testid={`rule-${rule.id}`}>
                          <TableCell>{getStatusIcon(rule.status)}</TableCell>
                          <TableCell className="font-medium">{rule.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{rule.category}</Badge>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{rule.description}</TableCell>
                          <TableCell className="text-sm">{rule.details}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="profiling">
              <Card>
                <CardHeader>
                  <CardTitle>Column Profiling</CardTitle>
                  <CardDescription>Detailed column statistics from Patient_Records table</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Column Name</TableHead>
                        <TableHead>Data Type</TableHead>
                        <TableHead>Null %</TableHead>
                        <TableHead>Unique %</TableHead>
                        <TableHead>Min Value</TableHead>
                        <TableHead>Max Value</TableHead>
                        <TableHead>Patterns</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {columnProfiles.map((col, idx) => (
                        <TableRow key={idx} data-testid={`profile-${col.name}`}>
                          <TableCell className="font-medium">{col.name}</TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="font-mono text-xs">
                              {col.type}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <span className={col.nullPercent > 10 ? "text-yellow-600" : ""}>
                              {col.nullPercent}%
                            </span>
                          </TableCell>
                          <TableCell>{col.uniquePercent}%</TableCell>
                          <TableCell className="font-mono text-xs">{col.minValue}</TableCell>
                          <TableCell className="font-mono text-xs">{col.maxValue}</TableCell>
                          <TableCell>
                            {col.patterns ? (
                              <div className="flex flex-wrap gap-1">
                                {col.patterns.map((p, i) => (
                                  <Badge key={i} variant="outline" className="text-xs">
                                    {p}
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
