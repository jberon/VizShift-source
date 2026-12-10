import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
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
  Clock,
  Eye,
  AlertTriangle,
  Layers,
} from "lucide-react";
import type { RegressionTest, TestRun } from "./types";
import { statusConfig, demoTests, demoTestRuns, formatDate } from "./data";

interface ResultsTabProps {
  isDemoMode: boolean;
  selectedTestId: string | null;
  testRuns: TestRun[] | undefined;
  runsLoading: boolean;
  onViewVisualDiff: (run: TestRun) => void;
}

export function ResultsTab({
  isDemoMode,
  selectedTestId,
  testRuns,
  runsLoading,
  onViewVisualDiff,
}: ResultsTabProps) {
  return (
    <div className="space-y-4">
      {isDemoMode && (
        <Card data-testid="card-failed-tests">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="h-5 w-5" />
              Failed Tests - Requires Attention
            </CardTitle>
            <CardDescription>
              Tests that failed validation with error details
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {demoTestRuns
                .filter((r) => r.status === "failed")
                .map((run) => {
                  const test = demoTests.find((t) => t.id === run.testId);
                  return (
                    <div
                      key={run.id}
                      className="rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/20 p-4"
                      data-testid={`card-failed-run-${run.id}`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-2">
                          <div className="font-medium">{test?.name || "Unknown Test"}</div>
                          <div className="text-sm text-muted-foreground">
                            Run at: {formatDate(run.runAt)}
                          </div>
                          {run.errorMessage && (
                            <div className="text-sm text-red-600 dark:text-red-400">
                              <strong>Error:</strong> {run.errorMessage}
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-4 text-sm mt-2">
                            <div>
                              <span className="text-muted-foreground">Qlik Value:</span>
                              <div className="font-mono">{run.qlikValue}</div>
                            </div>
                            <div>
                              <span className="text-muted-foreground">Power BI Value:</span>
                              <div className="font-mono">{run.powerBiValue}</div>
                            </div>
                          </div>
                        </div>
                        <Badge variant="destructive">
                          {run.variancePercent?.toFixed(2)}% variance
                        </Badge>
                      </div>
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>
      )}

      <Card data-testid="card-data-comparison">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5" />
            Data Comparison Results
          </CardTitle>
          <CardDescription>
            Side-by-side comparison of Qlik vs Power BI outputs
          </CardDescription>
        </CardHeader>
        <CardContent>
          {selectedTestId ? (
            runsLoading && !isDemoMode ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : !testRuns || testRuns.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <Clock className="h-12 w-12 text-muted-foreground mb-4" />
                <p className="text-muted-foreground">No test runs yet</p>
                <p className="text-sm text-muted-foreground">Run the test to see results</p>
              </div>
            ) : (
              <Table data-testid="table-test-runs">
                <TableHeader>
                  <TableRow>
                    <TableHead>Run Time</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Qlik Value</TableHead>
                    <TableHead>Power BI Value</TableHead>
                    <TableHead>Variance</TableHead>
                    <TableHead>Execution</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {testRuns.map((run) => {
                    const StatusIcon = statusConfig[run.status].icon;
                    return (
                      <TableRow key={run.id} data-testid={`row-run-${run.id}`}>
                        <TableCell>{formatDate(run.runAt)}</TableCell>
                        <TableCell>
                          <Badge
                            variant={statusConfig[run.status].variant}
                            data-testid={`badge-run-status-${run.id}`}
                          >
                            <StatusIcon className="mr-1 h-3 w-3" />
                            {run.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-sm">{run.qlikValue || "-"}</TableCell>
                        <TableCell className="font-mono text-sm">{run.powerBiValue || "-"}</TableCell>
                        <TableCell>
                          {run.variancePercent !== undefined ? (
                            <span className={run.variancePercent > 0 ? "text-red-500" : "text-green-500"}>
                              {run.discrepancy || `${run.variancePercent.toFixed(2)}%`}
                            </span>
                          ) : "-"}
                        </TableCell>
                        <TableCell>
                          {run.executionTimeMs ? `${run.executionTimeMs} ms` : "-"}
                        </TableCell>
                        <TableCell>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => onViewVisualDiff(run)}
                            data-testid={`button-view-diff-${run.id}`}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )
          ) : (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <Eye className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground">Select a test to view run history</p>
              <p className="text-sm text-muted-foreground">
                Click the eye icon on any test in the Test Cases tab
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {isDemoMode && (
        <Card data-testid="card-run-history">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5" />
              Recent Test Run History
            </CardTitle>
            <CardDescription>
              All test executions with timestamps
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[300px]">
              <div className="space-y-3">
                {demoTestRuns.map((run) => {
                  const test = demoTests.find((t) => t.id === run.testId);
                  const StatusIcon = statusConfig[run.status].icon;
                  return (
                    <div
                      key={run.id}
                      className="flex items-center justify-between p-3 rounded-lg border"
                      data-testid={`card-history-run-${run.id}`}
                    >
                      <div className="flex items-center gap-3">
                        <StatusIcon className={`h-5 w-5 ${statusConfig[run.status].color}`} />
                        <div>
                          <div className="font-medium">{test?.name}</div>
                          <div className="text-sm text-muted-foreground">
                            {formatDate(run.runAt)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={statusConfig[run.status].variant}>
                          {run.status}
                        </Badge>
                        {run.executionTimeMs && (
                          <span className="text-sm text-muted-foreground">
                            {run.executionTimeMs}ms
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
