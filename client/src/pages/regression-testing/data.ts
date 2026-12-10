import { z } from "zod";
import { CheckCircle, XCircle, MinusCircle, RefreshCw } from "lucide-react";
import type { RegressionTest, TestRun, TestSchedule, CoverageMetric, StatusConfig } from "./types";

export const testTypes = [
  { value: "kpi_comparison", label: "KPI Comparison" },
  { value: "row_count", label: "Row Count" },
  { value: "aggregation_match", label: "Aggregation Match" },
  { value: "visual_comparison", label: "Visual Comparison" },
  { value: "query_result", label: "Query Result" },
  { value: "data_quality", label: "Data Quality" },
];

export const frequencyOptions = [
  { value: "once", label: "Once" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

export const statusConfig: StatusConfig = {
  passed: { icon: CheckCircle, variant: "default", color: "text-green-500" },
  failed: { icon: XCircle, variant: "destructive", color: "text-red-500" },
  skipped: { icon: MinusCircle, variant: "secondary", color: "text-gray-500" },
  running: { icon: RefreshCw, variant: "outline", color: "text-blue-500" },
};

export const testFormSchema = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().optional(),
  testType: z.string().min(1, "Test type is required"),
  jobId: z.string().optional(),
  kpiName: z.string().optional(),
  tableName: z.string().optional(),
  fieldName: z.string().optional(),
  qlikQuery: z.string().optional(),
  powerBiQuery: z.string().optional(),
  expectedValue: z.string().optional(),
  tolerancePercent: z.coerce.number().min(0).max(100).default(0),
});

export const scheduleFormSchema = z.object({
  name: z.string().min(1, "Name is required"),
  frequency: z.string().min(1, "Frequency is required"),
  notificationEmail: z.string().email().optional().or(z.literal("")),
});

export type TestFormValues = z.infer<typeof testFormSchema>;
export type ScheduleFormValues = z.infer<typeof scheduleFormSchema>;

export const demoTests: RegressionTest[] = [
  {
    id: "test-1",
    name: "Total Revenue KPI Match",
    description: "Verify total revenue matches between Qlik and Power BI",
    testType: "kpi_comparison",
    jobId: "job-1",
    kpiName: "Total Revenue",
    tolerancePercent: 0.01,
    lastRunAt: "2026-01-28T10:30:00Z",
    lastStatus: "passed",
    createdAt: "2026-01-15T08:00:00Z",
    updatedAt: "2026-01-28T10:30:00Z",
  },
  {
    id: "test-2",
    name: "Patient Count Validation",
    description: "Row count comparison for patient records",
    testType: "row_count",
    jobId: "job-1",
    tableName: "Patients",
    tolerancePercent: 0,
    lastRunAt: "2026-01-28T10:30:00Z",
    lastStatus: "passed",
    createdAt: "2026-01-15T08:00:00Z",
    updatedAt: "2026-01-28T10:30:00Z",
  },
  {
    id: "test-3",
    name: "Monthly Sales Aggregation",
    description: "Sum of monthly sales should match within tolerance",
    testType: "aggregation_match",
    jobId: "job-2",
    tableName: "Sales",
    fieldName: "Amount",
    qlikQuery: "Sum(Amount)",
    powerBiQuery: "SUM(Sales[Amount])",
    tolerancePercent: 0.1,
    lastRunAt: "2026-01-28T09:15:00Z",
    lastStatus: "failed",
    createdAt: "2026-01-16T09:00:00Z",
    updatedAt: "2026-01-28T09:15:00Z",
  },
  {
    id: "test-4",
    name: "Dashboard Visual Comparison",
    description: "Visual regression test for main dashboard layout",
    testType: "visual_comparison",
    jobId: "job-1",
    tolerancePercent: 5,
    lastRunAt: "2026-01-27T14:00:00Z",
    lastStatus: "passed",
    createdAt: "2026-01-17T10:00:00Z",
    updatedAt: "2026-01-27T14:00:00Z",
  },
  {
    id: "test-5",
    name: "Average Order Value Check",
    description: "Verify AOV calculation accuracy",
    testType: "kpi_comparison",
    jobId: "job-2",
    kpiName: "Average Order Value",
    tolerancePercent: 0.5,
    lastRunAt: "2026-01-28T08:00:00Z",
    lastStatus: "passed",
    createdAt: "2026-01-18T11:00:00Z",
    updatedAt: "2026-01-28T08:00:00Z",
  },
  {
    id: "test-6",
    name: "Data Quality - Null Values",
    description: "Check for unexpected null values in critical fields",
    testType: "data_quality",
    tableName: "Orders",
    tolerancePercent: 1,
    lastRunAt: "2026-01-28T07:30:00Z",
    lastStatus: "skipped",
    createdAt: "2026-01-19T12:00:00Z",
    updatedAt: "2026-01-28T07:30:00Z",
  },
  {
    id: "test-7",
    name: "YTD Revenue Query Match",
    description: "Compare YTD revenue calculations",
    testType: "query_result",
    jobId: "job-1",
    qlikQuery: "Sum({<Year={$(=Year(Today()))}>} Revenue)",
    powerBiQuery: "CALCULATE(SUM(Facts[Revenue]), YEAR(TODAY()))",
    tolerancePercent: 0.05,
    lastRunAt: "2026-01-28T11:00:00Z",
    lastStatus: "running",
    createdAt: "2026-01-20T08:00:00Z",
    updatedAt: "2026-01-28T11:00:00Z",
  },
  {
    id: "test-8",
    name: "Customer Segmentation Match",
    description: "Verify customer counts per segment",
    testType: "aggregation_match",
    tableName: "Customers",
    fieldName: "Segment",
    tolerancePercent: 0,
    lastRunAt: "2026-01-27T16:45:00Z",
    lastStatus: "failed",
    createdAt: "2026-01-21T09:00:00Z",
    updatedAt: "2026-01-27T16:45:00Z",
  },
];

export const demoTestRuns: TestRun[] = [
  {
    id: "run-1",
    testId: "test-1",
    status: "passed",
    qlikValue: "$12,456,789.45",
    powerBiValue: "$12,456,789.45",
    discrepancy: "0.00%",
    variancePercent: 0,
    executionTimeMs: 1234,
    runAt: "2026-01-28T10:30:00Z",
  },
  {
    id: "run-2",
    testId: "test-1",
    status: "passed",
    qlikValue: "$12,234,567.89",
    powerBiValue: "$12,234,567.89",
    discrepancy: "0.00%",
    variancePercent: 0,
    executionTimeMs: 1156,
    runAt: "2026-01-27T10:30:00Z",
  },
  {
    id: "run-3",
    testId: "test-3",
    status: "failed",
    qlikValue: "$8,567,234.12",
    powerBiValue: "$8,423,891.67",
    discrepancy: "-1.67%",
    variancePercent: 1.67,
    executionTimeMs: 2345,
    errorMessage: "Variance of 1.67% exceeds tolerance threshold of 0.1%",
    runAt: "2026-01-28T09:15:00Z",
  },
  {
    id: "run-4",
    testId: "test-3",
    status: "passed",
    qlikValue: "$8,234,567.89",
    powerBiValue: "$8,234,567.89",
    discrepancy: "0.00%",
    variancePercent: 0,
    executionTimeMs: 2123,
    runAt: "2026-01-27T09:15:00Z",
  },
  {
    id: "run-5",
    testId: "test-8",
    status: "failed",
    qlikValue: "Enterprise: 1,234 | SMB: 5,678 | Startup: 2,345",
    powerBiValue: "Enterprise: 1,234 | SMB: 5,612 | Startup: 2,345",
    discrepancy: "SMB segment mismatch: 66 records",
    variancePercent: 1.16,
    executionTimeMs: 3456,
    errorMessage: "SMB segment count differs by 66 records (5,678 vs 5,612)",
    runAt: "2026-01-27T16:45:00Z",
  },
];

export const demoSchedules: TestSchedule[] = [
  {
    id: "sched-1",
    testId: "test-1",
    name: "Daily Revenue Check",
    frequency: "daily",
    notificationEmail: "data-team@hospital.org",
    nextRunAt: "2026-01-29T06:00:00Z",
    isActive: true,
    createdAt: "2026-01-15T08:00:00Z",
  },
  {
    id: "sched-2",
    testId: "test-2",
    name: "Weekly Patient Count",
    frequency: "weekly",
    notificationEmail: "qa@hospital.org",
    nextRunAt: "2026-02-03T08:00:00Z",
    isActive: true,
    createdAt: "2026-01-16T09:00:00Z",
  },
  {
    id: "sched-3",
    testId: "test-4",
    name: "Monthly Visual Regression",
    frequency: "monthly",
    nextRunAt: "2026-02-01T00:00:00Z",
    isActive: false,
    createdAt: "2026-01-17T10:00:00Z",
  },
];

export const demoCoverageMetrics: CoverageMetric[] = [
  { category: "KPI Calculations", total: 25, covered: 22, percentage: 88 },
  { category: "Data Tables", total: 45, covered: 38, percentage: 84 },
  { category: "Visual Elements", total: 18, covered: 12, percentage: 67 },
  { category: "Business Rules", total: 32, covered: 28, percentage: 88 },
  { category: "Security Filters", total: 8, covered: 8, percentage: 100 },
];

export const formatDate = (dateString?: string) => {
  if (!dateString) return "-";
  return new Date(dateString).toLocaleString();
};
