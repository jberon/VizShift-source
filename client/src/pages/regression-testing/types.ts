import { CheckCircle } from "lucide-react";

export interface RegressionTest {
  id: string;
  name: string;
  description?: string;
  testType: string;
  jobId?: string;
  kpiName?: string;
  tableName?: string;
  fieldName?: string;
  qlikQuery?: string;
  powerBiQuery?: string;
  expectedValue?: string;
  tolerancePercent: number;
  lastRunAt?: string;
  lastStatus?: "passed" | "failed" | "skipped" | "running";
  createdAt: string;
  updatedAt: string;
}

export interface TestRun {
  id: string;
  testId: string;
  status: "passed" | "failed" | "skipped" | "running";
  qlikValue?: string;
  powerBiValue?: string;
  discrepancy?: string;
  variancePercent?: number;
  executionTimeMs?: number;
  screenshotQlik?: string;
  screenshotPowerBi?: string;
  errorMessage?: string;
  runAt: string;
}

export interface TestSchedule {
  id: string;
  testId: string;
  name: string;
  frequency: string;
  notificationEmail?: string;
  nextRunAt?: string;
  isActive: boolean;
  createdAt: string;
}

export interface CoverageMetric {
  category: string;
  total: number;
  covered: number;
  percentage: number;
}

export interface TestStats {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  running: number;
  scheduled: number;
}

export type StatusConfig = Record<string, { icon: typeof CheckCircle; variant: "default" | "secondary" | "destructive" | "outline"; color: string }>;
