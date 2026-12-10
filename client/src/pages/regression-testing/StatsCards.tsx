import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TestTube2,
  CheckCircle,
  XCircle,
  Calendar,
  RefreshCw,
  MinusCircle,
} from "lucide-react";
import type { TestStats } from "./types";

interface StatsCardsProps {
  stats: TestStats;
  testsLoading: boolean;
  schedulesLoading: boolean;
  isDemoMode: boolean;
}

export function StatsCards({ stats, testsLoading, schedulesLoading, isDemoMode }: StatsCardsProps) {
  return (
    <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
      <Card data-testid="card-stat-total">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Total Tests</CardTitle>
          <TestTube2 className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold" data-testid="stat-total-tests">
            {testsLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.total}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-stat-passed">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Passed</CardTitle>
          <CheckCircle className="h-4 w-4 text-green-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-green-500" data-testid="stat-passed-tests">
            {testsLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.passed}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-stat-failed">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Failed</CardTitle>
          <XCircle className="h-4 w-4 text-red-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-red-500" data-testid="stat-failed-tests">
            {testsLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.failed}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-stat-skipped">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Skipped</CardTitle>
          <MinusCircle className="h-4 w-4 text-gray-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-gray-500" data-testid="stat-skipped-tests">
            {testsLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.skipped}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-stat-running">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Running</CardTitle>
          <RefreshCw className="h-4 w-4 text-blue-500" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-blue-500" data-testid="stat-running-tests">
            {testsLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.running}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-stat-scheduled">
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Scheduled</CardTitle>
          <Calendar className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold" data-testid="stat-scheduled-runs">
            {schedulesLoading && !isDemoMode ? <Skeleton className="h-8 w-16" /> : stats.scheduled}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
