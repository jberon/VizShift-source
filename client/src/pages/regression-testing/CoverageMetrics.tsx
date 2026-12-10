import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Target } from "lucide-react";
import type { CoverageMetric } from "./types";

interface CoverageMetricsProps {
  coverageMetrics: CoverageMetric[];
  overallCoverage: number;
}

export function CoverageMetrics({ coverageMetrics, overallCoverage }: CoverageMetricsProps) {
  return (
    <Card data-testid="card-test-coverage">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Target className="h-5 w-5" />
          Test Coverage Metrics
        </CardTitle>
        <CardDescription>
          Overall coverage: {overallCoverage}%
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          {coverageMetrics.map((metric) => (
            <div key={metric.category} className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span>{metric.category}</span>
                <span className="text-muted-foreground">
                  {metric.covered}/{metric.total} ({metric.percentage}%)
                </span>
              </div>
              <Progress value={metric.percentage} className="h-2" data-testid={`progress-coverage-${metric.category.toLowerCase().replace(/\s+/g, '-')}`} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
