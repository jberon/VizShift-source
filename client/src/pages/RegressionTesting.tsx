import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  TestTube2,
  Calendar,
  Download,
  BarChart3,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import type { ConversionJob } from "@shared/schema";
import type { RegressionTest, TestRun, TestSchedule } from "./regression-testing/types";
import {
  testFormSchema,
  scheduleFormSchema,
  demoTests,
  demoTestRuns,
  demoSchedules,
  demoCoverageMetrics,
} from "./regression-testing/data";
import type { TestFormValues, ScheduleFormValues } from "./regression-testing/data";
import { StatsCards } from "./regression-testing/StatsCards";
import { CoverageMetrics } from "./regression-testing/CoverageMetrics";
import { TestCasesTab } from "./regression-testing/TestCasesTab";
import { ResultsTab } from "./regression-testing/ResultsTab";
import { SchedulesTab } from "./regression-testing/SchedulesTab";
import { VisualDiffDialog } from "./regression-testing/VisualDiffDialog";

export default function RegressionTesting() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [editingTest, setEditingTest] = useState<RegressionTest | null>(null);
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  const [selectedTestForSchedule, setSelectedTestForSchedule] = useState<string>("");
  const [visualDiffOpen, setVisualDiffOpen] = useState(false);
  const [selectedRunForDiff, setSelectedRunForDiff] = useState<TestRun | null>(null);

  const testForm = useForm<TestFormValues>({
    resolver: zodResolver(testFormSchema),
    defaultValues: {
      name: "",
      description: "",
      testType: "",
      jobId: "",
      kpiName: "",
      tableName: "",
      fieldName: "",
      qlikQuery: "",
      powerBiQuery: "",
      expectedValue: "",
      tolerancePercent: 0,
    },
  });

  const scheduleForm = useForm<ScheduleFormValues>({
    resolver: zodResolver(scheduleFormSchema),
    defaultValues: {
      name: "",
      frequency: "",
      notificationEmail: "",
    },
  });

  const testType = testForm.watch("testType");

  const {
    data: apiTests,
    isLoading: testsLoading,
    isError: testsError,
    error: testsQueryError,
    refetch: refetchTests,
    isFetching: testsFetching,
  } = useQuery<RegressionTest[]>({
    queryKey: ["/api/regression-tests"],
  });

  const {
    data: jobs,
    isError: jobsError,
    error: jobsQueryError,
    refetch: refetchJobs,
    isFetching: jobsFetching,
  } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const {
    data: apiTestRuns,
    isLoading: runsLoading,
    isError: runsError,
    error: runsQueryError,
    refetch: refetchRuns,
    isFetching: runsFetching,
  } = useQuery<TestRun[]>({
    queryKey: ["/api/test-runs", selectedTestId],
    enabled: !!selectedTestId && !isDemoMode,
  });

  const {
    data: apiSchedules,
    isLoading: schedulesLoading,
    isError: schedulesError,
    error: schedulesQueryError,
    refetch: refetchSchedules,
    isFetching: schedulesFetching,
  } = useQuery<TestSchedule[]>({
    queryKey: ["/api/test-schedules"],
  });

  const tests = isDemoMode ? demoTests : (apiTests ?? []);
  const testRuns = isDemoMode
    ? demoTestRuns.filter(r => r.testId === selectedTestId)
    : apiTestRuns;
  const schedules = isDemoMode ? demoSchedules : (apiSchedules ?? []);
  const coverageMetrics = isDemoMode ? demoCoverageMetrics : [];

  const createTestMutation = useMutation({
    mutationFn: async (data: TestFormValues) => {
      return apiRequest("POST", "/api/regression-tests", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/regression-tests"] });
      testForm.reset();
      toast({ title: "Regression test created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create regression test", variant: "destructive" });
    },
  });

  const updateTestMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: TestFormValues }) => {
      return apiRequest("PATCH", `/api/regression-tests/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/regression-tests"] });
      setEditingTest(null);
      testForm.reset();
      toast({ title: "Regression test updated" });
    },
    onError: () => {
      toast({ title: "Failed to update regression test", variant: "destructive" });
    },
  });

  const deleteTestMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/regression-tests/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/regression-tests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/test-runs"] });
      if (selectedTestId) {
        setSelectedTestId(null);
      }
      toast({ title: "Regression test deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete regression test", variant: "destructive" });
    },
  });

  const runTestMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("POST", `/api/regression-tests/${id}/run`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/regression-tests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/test-runs", selectedTestId] });
      toast({ title: "Test executed successfully" });
    },
    onError: () => {
      toast({ title: "Failed to run test", variant: "destructive" });
    },
  });

  const createScheduleMutation = useMutation({
    mutationFn: async (data: ScheduleFormValues & { testId: string }) => {
      return apiRequest("POST", "/api/test-schedules", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/test-schedules"] });
      scheduleForm.reset();
      setSelectedTestForSchedule("");
      toast({ title: "Schedule created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create schedule", variant: "destructive" });
    },
  });

  const toggleScheduleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      return apiRequest("PATCH", `/api/test-schedules/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/test-schedules"] });
      toast({ title: "Schedule updated" });
    },
    onError: () => {
      toast({ title: "Failed to update schedule", variant: "destructive" });
    },
  });

  const deleteScheduleMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/test-schedules/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/test-schedules"] });
      toast({ title: "Schedule deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete schedule", variant: "destructive" });
    },
  });

  const onTestSubmit = (data: TestFormValues) => {
    if (isDemoMode) {
      toast({ title: "Demo mode: Test would be saved", description: data.name });
      testForm.reset();
      return;
    }
    if (editingTest) {
      updateTestMutation.mutate({ id: editingTest.id, data });
    } else {
      createTestMutation.mutate(data);
    }
  };

  const onScheduleSubmit = (data: ScheduleFormValues) => {
    if (!selectedTestForSchedule) {
      toast({ title: "Please select a test for the schedule", variant: "destructive" });
      return;
    }
    if (isDemoMode) {
      toast({ title: "Demo mode: Schedule would be created", description: data.name });
      scheduleForm.reset();
      setSelectedTestForSchedule("");
      return;
    }
    createScheduleMutation.mutate({ ...data, testId: selectedTestForSchedule });
  };

  const handleEditTest = (test: RegressionTest) => {
    setEditingTest(test);
    testForm.reset({
      name: test.name,
      description: test.description || "",
      testType: test.testType,
      jobId: test.jobId || "",
      kpiName: test.kpiName || "",
      tableName: test.tableName || "",
      fieldName: test.fieldName || "",
      qlikQuery: test.qlikQuery || "",
      powerBiQuery: test.powerBiQuery || "",
      expectedValue: test.expectedValue || "",
      tolerancePercent: test.tolerancePercent,
    });
  };

  const handleCancelEdit = () => {
    setEditingTest(null);
    testForm.reset();
  };

  const handleDeleteTest = (test: RegressionTest) => {
    if (confirm(`Are you sure you want to delete "${test.name}"?`)) {
      if (isDemoMode) {
        toast({ title: "Demo mode: Test would be deleted" });
        return;
      }
      deleteTestMutation.mutate(test.id);
    }
  };

  const handleRunTest = (testId: string) => {
    if (isDemoMode) {
      toast({ title: "Demo mode: Test would run" });
      return;
    }
    runTestMutation.mutate(testId);
  };

  const handleViewRuns = (test: RegressionTest) => {
    setSelectedTestId(test.id);
  };

  const handleDeleteSchedule = (schedule: TestSchedule) => {
    if (confirm(`Are you sure you want to delete schedule "${schedule.name}"?`)) {
      if (isDemoMode) {
        toast({ title: "Demo mode: Schedule would be deleted" });
        return;
      }
      deleteScheduleMutation.mutate(schedule.id);
    }
  };

  const handleToggleSchedule = (id: string, isActive: boolean) => {
    if (isDemoMode) {
      toast({ title: "Demo mode: Schedule would be toggled" });
      return;
    }
    toggleScheduleMutation.mutate({ id, isActive });
  };

  const getTestName = (testId: string) => {
    const test = tests?.find((t) => t.id === testId);
    return test?.name || testId;
  };

  const stats = {
    total: tests?.length || 0,
    passed: tests?.filter((t) => t.lastStatus === "passed").length || 0,
    failed: tests?.filter((t) => t.lastStatus === "failed").length || 0,
    skipped: tests?.filter((t) => t.lastStatus === "skipped").length || 0,
    running: tests?.filter((t) => t.lastStatus === "running").length || 0,
    scheduled: schedules?.filter((s) => s.isActive).length || 0,
  };

  const overallCoverage = coverageMetrics.length > 0
    ? Math.round(coverageMetrics.reduce((sum, m) => sum + m.percentage, 0) / coverageMetrics.length)
    : 0;

  const handleExportReport = () => {
    const report = {
      generatedAt: new Date().toISOString(),
      summary: stats,
      tests: tests,
      recentRuns: isDemoMode ? demoTestRuns : (testRuns ?? []),
      schedules: schedules,
      coverage: coverageMetrics,
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `regression-test-report-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    toast({ title: "Report exported successfully" });
  };

  const handleViewVisualDiff = (run: TestRun) => {
    setSelectedRunForDiff(run);
    setVisualDiffOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-page-title">
            <TestTube2 className="h-8 w-8 text-primary" />
            Regression Testing
          </h1>
          <p className="text-muted-foreground" data-testid="text-page-description">
            Automate QA testing for Qlik to Power BI migrations. Create, run, and schedule tests to ensure data consistency and accuracy.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={handleExportReport}
            data-testid="button-export-report"
          >
            <Download className="mr-2 h-4 w-4" />
            Export Report
          </Button>
        </div>
      </div>

      {!isDemoMode && (
        <>
          {[
            {
              show: testsError,
              key: "tests",
              title: "Couldn't load regression tests",
              error: testsQueryError,
              retry: refetchTests,
              fetching: testsFetching,
            },
            {
              show: jobsError,
              key: "jobs",
              title: "Couldn't load conversion jobs",
              error: jobsQueryError,
              retry: refetchJobs,
              fetching: jobsFetching,
            },
            {
              show: schedulesError,
              key: "schedules",
              title: "Couldn't load test schedules",
              error: schedulesQueryError,
              retry: refetchSchedules,
              fetching: schedulesFetching,
            },
            {
              show: runsError,
              key: "runs",
              title: "Couldn't load test run history",
              error: runsQueryError,
              retry: refetchRuns,
              fetching: runsFetching,
            },
          ].filter((item) => item.show).map((item) => (
            <Alert key={item.key} variant="destructive" data-testid={`error-regression-${item.key}`}>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>{item.title}</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{item.error instanceof Error ? item.error.message : "This data is temporarily unavailable."}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => item.retry()}
                  disabled={item.fetching}
                  data-testid={`button-retry-regression-${item.key}`}
                >
                  <RefreshCw className={`mr-2 h-4 w-4 ${item.fetching ? "animate-spin" : ""}`} />
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          ))}
        </>
      )}

      {(isDemoMode || ((!testsError || apiTests !== undefined) && (!schedulesError || apiSchedules !== undefined))) && (
        <StatsCards
          stats={stats}
          testsLoading={testsLoading}
          schedulesLoading={schedulesLoading}
          isDemoMode={isDemoMode}
        />
      )}

      {isDemoMode && coverageMetrics.length > 0 && (
        <CoverageMetrics
          coverageMetrics={coverageMetrics}
          overallCoverage={overallCoverage}
        />
      )}

      <Tabs defaultValue="tests" className="space-y-4">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="tests" data-testid="tab-tests">
            <TestTube2 className="mr-2 h-4 w-4" />
            Test Cases
          </TabsTrigger>
          <TabsTrigger value="results" data-testid="tab-results">
            <BarChart3 className="mr-2 h-4 w-4" />
            Results & History
          </TabsTrigger>
          <TabsTrigger value="schedules" data-testid="tab-schedules">
            <Calendar className="mr-2 h-4 w-4" />
            Schedules
          </TabsTrigger>
        </TabsList>

        <TabsContent value="tests">
          {(isDemoMode || !testsError || apiTests !== undefined) && <TestCasesTab
            tests={tests}
            testsLoading={testsLoading}
            isDemoMode={isDemoMode}
            editingTest={editingTest}
            testForm={testForm}
            testType={testType}
            jobs={jobs}
            createTestPending={createTestMutation.isPending}
            updateTestPending={updateTestMutation.isPending}
            runTestPending={runTestMutation.isPending}
            deleteTestPending={deleteTestMutation.isPending}
            onTestSubmit={onTestSubmit}
            onEditTest={handleEditTest}
            onCancelEdit={handleCancelEdit}
            onDeleteTest={handleDeleteTest}
            onRunTest={handleRunTest}
            onViewRuns={handleViewRuns}
          />}
        </TabsContent>

        <TabsContent value="results">
          {(isDemoMode || !selectedTestId || !runsError || apiTestRuns !== undefined) && <ResultsTab
            isDemoMode={isDemoMode}
            selectedTestId={selectedTestId}
            testRuns={testRuns}
            runsLoading={runsLoading}
            onViewVisualDiff={handleViewVisualDiff}
          />}
        </TabsContent>

        <TabsContent value="schedules">
          {(isDemoMode || !schedulesError || apiSchedules !== undefined) && <SchedulesTab
            tests={tests}
            schedules={schedules}
            schedulesLoading={schedulesLoading}
            isDemoMode={isDemoMode}
            scheduleForm={scheduleForm}
            selectedTestForSchedule={selectedTestForSchedule}
            setSelectedTestForSchedule={setSelectedTestForSchedule}
            createSchedulePending={createScheduleMutation.isPending}
            deleteSchedulePending={deleteScheduleMutation.isPending}
            onScheduleSubmit={onScheduleSubmit}
            onToggleSchedule={handleToggleSchedule}
            onDeleteSchedule={handleDeleteSchedule}
            getTestName={getTestName}
          />}
        </TabsContent>
      </Tabs>

      <VisualDiffDialog
        open={visualDiffOpen}
        onOpenChange={setVisualDiffOpen}
        selectedRun={selectedRunForDiff}
      />
    </div>
  );
}
