import { UseFormReturn } from "react-hook-form";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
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
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  TestTube2,
  Play,
  Clock,
  Edit,
  Loader2,
  Eye,
  Trash2,
} from "lucide-react";
import type { RegressionTest } from "./types";
import type { TestFormValues } from "./data";
import { testTypes, statusConfig } from "./data";
import type { ConversionJob } from "@shared/schema";

interface TestCasesTabProps {
  tests: RegressionTest[] | undefined;
  testsLoading: boolean;
  isDemoMode: boolean;
  editingTest: RegressionTest | null;
  testForm: UseFormReturn<TestFormValues>;
  testType: string;
  jobs: ConversionJob[] | undefined;
  createTestPending: boolean;
  updateTestPending: boolean;
  runTestPending: boolean;
  deleteTestPending: boolean;
  onTestSubmit: (data: TestFormValues) => void;
  onEditTest: (test: RegressionTest) => void;
  onCancelEdit: () => void;
  onDeleteTest: (test: RegressionTest) => void;
  onRunTest: (testId: string) => void;
  onViewRuns: (test: RegressionTest) => void;
}

export function TestCasesTab({
  tests,
  testsLoading,
  isDemoMode,
  editingTest,
  testForm,
  testType,
  jobs,
  createTestPending,
  updateTestPending,
  runTestPending,
  deleteTestPending,
  onTestSubmit,
  onEditTest,
  onCancelEdit,
  onDeleteTest,
  onRunTest,
  onViewRuns,
}: TestCasesTabProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle data-testid="text-form-title">
            {editingTest ? "Edit Regression Test" : "Create Regression Test"}
          </CardTitle>
          <CardDescription>
            {editingTest
              ? "Update the regression test configuration"
              : "Define a new regression test to validate Qlik to Power BI migration"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...testForm}>
            <form onSubmit={testForm.handleSubmit(onTestSubmit)} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={testForm.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Name *</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="Sales KPI Comparison Test"
                          data-testid="input-test-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={testForm.control}
                  name="testType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Test Type *</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-test-type">
                            <SelectValue placeholder="Select test type" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {testTypes.map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                              {type.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={testForm.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder="Optional description of the test"
                        data-testid="input-test-description"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={testForm.control}
                  name="jobId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Job ID</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-job-id">
                            <SelectValue placeholder="Select a job (optional)" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="none">None</SelectItem>
                          {jobs?.map((job) => (
                            <SelectItem key={job.id} value={job.id}>
                              {job.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {testType === "kpi_comparison" && (
                  <FormField
                    control={testForm.control}
                    name="kpiName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>KPI Name</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="Total Revenue"
                            data-testid="input-kpi-name"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={testForm.control}
                  name="tableName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Table Name</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="SalesData"
                          data-testid="input-table-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={testForm.control}
                  name="fieldName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Field Name</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="Amount"
                          data-testid="input-field-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={testForm.control}
                  name="qlikQuery"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Qlik Query</FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          placeholder="Sum(Amount)"
                          className="min-h-[80px]"
                          data-testid="textarea-qlik-query"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={testForm.control}
                  name="powerBiQuery"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Power BI Query</FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          placeholder="SUM(SalesData[Amount])"
                          className="min-h-[80px]"
                          data-testid="textarea-powerbi-query"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={testForm.control}
                  name="expectedValue"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Expected Value</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="1000000"
                          data-testid="input-expected-value"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={testForm.control}
                  name="tolerancePercent"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Tolerance (%)</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          placeholder="0"
                          data-testid="input-tolerance-percent"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={createTestPending || updateTestPending}
                  data-testid="button-submit-test"
                >
                  {(createTestPending || updateTestPending) && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {editingTest ? "Update Test" : "Create Test"}
                </Button>
                {editingTest && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onCancelEdit}
                    data-testid="button-cancel-edit"
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Regression Tests</CardTitle>
          <CardDescription>
            View and manage all regression tests
          </CardDescription>
        </CardHeader>
        <CardContent>
          {testsLoading && !isDemoMode ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : !tests || tests.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <TestTube2 className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground">No regression tests created yet</p>
              <p className="text-sm text-muted-foreground">Create your first test above</p>
            </div>
          ) : (
            <Table data-testid="table-regression-tests">
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Tolerance</TableHead>
                  <TableHead>Last Run</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tests.map((test) => {
                  const statusInfo = test.lastStatus ? statusConfig[test.lastStatus] : null;
                  const StatusIcon = statusInfo?.icon || Clock;
                  return (
                    <TableRow key={test.id} data-testid={`row-test-${test.id}`}>
                      <TableCell>
                        <div>
                          <div className="font-medium">{test.name}</div>
                          {test.description && (
                            <div className="text-sm text-muted-foreground">{test.description}</div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" data-testid={`badge-type-${test.id}`}>
                          {testTypes.find((t) => t.value === test.testType)?.label || test.testType}
                        </Badge>
                      </TableCell>
                      <TableCell>{test.tolerancePercent}%</TableCell>
                      <TableCell>{test.lastRunAt ? new Date(test.lastRunAt).toLocaleString() : "-"}</TableCell>
                      <TableCell>
                        {test.lastStatus ? (
                          <Badge
                            variant={statusInfo?.variant || "outline"}
                            data-testid={`badge-status-${test.id}`}
                          >
                            <StatusIcon className={`mr-1 h-3 w-3 ${test.lastStatus === 'running' ? 'animate-spin' : ''}`} />
                            {test.lastStatus}
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            <Clock className="mr-1 h-3 w-3" />
                            Not run
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => onRunTest(test.id)}
                            disabled={runTestPending}
                            data-testid={`button-run-test-${test.id}`}
                          >
                            {runTestPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Play className="h-4 w-4" />
                            )}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => onViewRuns(test)}
                            data-testid={`button-view-runs-${test.id}`}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => onEditTest(test)}
                            data-testid={`button-edit-test-${test.id}`}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => onDeleteTest(test)}
                            disabled={deleteTestPending}
                            data-testid={`button-delete-test-${test.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
