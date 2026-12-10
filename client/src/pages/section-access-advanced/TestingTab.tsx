import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  Database,
  TestTube,
  UserCheck,
  ShieldAlert,
} from "lucide-react";
import type { TestCase } from "./types";
import { securityGaps } from "./data";

interface TestingTabProps {
  testCaseList: TestCase[];
  updateTestStatus: (id: string, status: TestCase["status"]) => void;
}

export function TestingTab({ testCaseList, updateTestStatus }: TestingTabProps) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TestTube className="h-5 w-5 text-violet-500" />
              Security Test Cases
            </CardTitle>
            <CardDescription>
              Validation checklist for row-level security implementation
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[400px]">
              <div className="space-y-3">
                {testCaseList.map((testCase) => (
                  <Card key={testCase.id} data-testid={`test-case-${testCase.id}`}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <Badge variant="outline">{testCase.category}</Badge>
                            <Badge 
                              className={
                                testCase.status === "passed" 
                                  ? "bg-green-500/10 text-green-600" 
                                  : testCase.status === "failed"
                                  ? "bg-red-500/10 text-red-600"
                                  : "bg-gray-500/10 text-gray-600"
                              }
                            >
                              {testCase.status === "passed" && <CheckCircle2 className="h-3 w-3 mr-1" />}
                              {testCase.status === "failed" && <AlertTriangle className="h-3 w-3 mr-1" />}
                              {testCase.status.charAt(0).toUpperCase() + testCase.status.slice(1)}
                            </Badge>
                          </div>
                          <h4 className="font-medium text-sm">{testCase.name}</h4>
                          <p className="text-xs text-muted-foreground">{testCase.description}</p>
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="sm"
                            onClick={() => updateTestStatus(testCase.id, "passed")}
                            className={testCase.status === "passed" ? "bg-green-500/10" : ""}
                            data-testid={`button-pass-${testCase.id}`}
                          >
                            <CheckCircle2 className="h-4 w-4 text-green-600" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm"
                            onClick={() => updateTestStatus(testCase.id, "failed")}
                            className={testCase.status === "failed" ? "bg-red-500/10" : ""}
                            data-testid={`button-fail-${testCase.id}`}
                          >
                            <AlertTriangle className="h-4 w-4 text-red-600" />
                          </Button>
                        </div>
                      </div>
                      <div className="mt-2">
                        <p className="text-xs font-medium mb-1">Steps:</p>
                        <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal list-inside">
                          {testCase.steps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                      </div>
                      <div className="mt-2 p-2 bg-green-500/10 rounded">
                        <p className="text-xs"><strong>Expected:</strong> {testCase.expectedResult}</p>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-500" />
              Security Gaps to Check
            </CardTitle>
            <CardDescription>
              Common vulnerabilities in RLS implementations
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-[400px]">
              <div className="space-y-3">
                {securityGaps.map((gap, idx) => (
                  <div 
                    key={idx} 
                    className={`p-3 rounded border ${
                      gap.severity === "critical" 
                        ? "bg-red-500/10 border-red-500/30" 
                        : gap.severity === "high"
                        ? "bg-orange-500/10 border-orange-500/30"
                        : "bg-yellow-500/10 border-yellow-500/30"
                    }`}
                    data-testid={`security-gap-${idx}`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <ShieldAlert className={`h-4 w-4 ${
                        gap.severity === "critical" ? "text-red-500" : 
                        gap.severity === "high" ? "text-orange-500" : "text-yellow-500"
                      }`} />
                      <span className="font-medium text-sm">{gap.gap}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {gap.severity}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mb-2">{gap.description}</p>
                    <p className="text-xs flex items-start gap-1">
                      <Lightbulb className="h-3 w-3 mt-0.5 text-blue-500" />
                      <span>{gap.recommendation}</span>
                    </p>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-violet-500" />
            User Impersonation Testing Guide
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-muted rounded-md">
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <Badge className="bg-blue-500/10 text-blue-500">Step 1</Badge>
                Power BI Desktop
              </h4>
              <p className="text-sm text-muted-foreground">
                Go to Modeling tab → View as Roles. Select the security role and enter a test user email to simulate their data access.
              </p>
            </div>
            <div className="p-4 bg-muted rounded-md">
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <Badge className="bg-blue-500/10 text-blue-500">Step 2</Badge>
                Power BI Service
              </h4>
              <p className="text-sm text-muted-foreground">
                Use "Test as role" feature in dataset settings. Verify data filters correctly for each role before sharing reports.
              </p>
            </div>
            <div className="p-4 bg-muted rounded-md">
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <Badge className="bg-blue-500/10 text-blue-500">Step 3</Badge>
                End-to-End Validation
              </h4>
              <p className="text-sm text-muted-foreground">
                Log in as actual test users to verify complete data flow. Check exports, subscriptions, and embedded scenarios.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-5 w-5 text-violet-500" />
            Data Comparison Checklist
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Validation Item</TableHead>
                <TableHead>Qlik Source</TableHead>
                <TableHead>Power BI Target</TableHead>
                <TableHead className="text-center">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-medium">Row count per user</TableCell>
                <TableCell className="text-muted-foreground">Export count with Section Access user</TableCell>
                <TableCell className="text-muted-foreground">Export count with RLS filtered user</TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline">Pending</Badge>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Aggregate totals match</TableCell>
                <TableCell className="text-muted-foreground">Sum/Count in Qlik chart</TableCell>
                <TableCell className="text-muted-foreground">Sum/Count in Power BI visual</TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline">Pending</Badge>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Hidden columns not accessible</TableCell>
                <TableCell className="text-muted-foreground">OMIT columns hidden in expressions</TableCell>
                <TableCell className="text-muted-foreground">Columns hidden or in separate table</TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline">Pending</Badge>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Wildcard users see all data</TableCell>
                <TableCell className="text-muted-foreground">* users in Section Access</TableCell>
                <TableCell className="text-muted-foreground">Users with no filter in RLS</TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline">Pending</Badge>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Cross-filter behavior</TableCell>
                <TableCell className="text-muted-foreground">Related tables filtered correctly</TableCell>
                <TableCell className="text-muted-foreground">Relationships propagate security</TableCell>
                <TableCell className="text-center">
                  <Badge variant="outline">Pending</Badge>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
