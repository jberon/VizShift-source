import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Clock,
  AlertTriangle,
  CheckCircle,
  Download,
  FileText,
  Target,
  Lightbulb,
  TrendingUp,
} from "lucide-react";
import type { MigrationRecommendation } from "./types";
import { dataSourceTypes, useCases, refreshFrequencies, effortColors } from "./data";

interface RecommendationsTabProps {
  recommendations: MigrationRecommendation[];
  totalDays: number;
  onExportPlan: () => void;
}

export function RecommendationsTab({ recommendations, totalDays, onExportPlan }: RecommendationsTabProps) {
  if (recommendations.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12">
          <Target className="h-12 w-12 text-muted-foreground mb-4" />
          <h3 className="text-lg font-semibold mb-2">No Recommendations Yet</h3>
          <p className="text-muted-foreground text-center max-w-md mb-4">
            Add ODAG configurations in the Configuration tab and click "Analyze All" to generate migration recommendations.
          </p>
          <Button variant="outline" onClick={() => document.querySelector('[data-testid="tab-config"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))} data-testid="button-go-to-config">
            Go to Configurations
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                <FileText className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="stat-total-configs">{recommendations.length}</p>
                <p className="text-xs text-muted-foreground">Total Configurations</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-2/10">
                <Clock className="h-5 w-5 text-chart-2" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="stat-total-days">{totalDays}</p>
                <p className="text-xs text-muted-foreground">Total Effort (Days)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-green-500/10">
                <TrendingUp className="h-5 w-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="stat-low-effort">
                  {recommendations.filter(r => r.effortEstimate === "Low" || r.effortEstimate === "Medium").length}
                </p>
                <p className="text-xs text-muted-foreground">Low/Medium Effort</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-orange-500/10">
                <AlertTriangle className="h-5 w-5 text-orange-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="stat-high-effort">
                  {recommendations.filter(r => r.effortEstimate === "High" || r.effortEstimate === "Very High").length}
                </p>
                <p className="text-xs text-muted-foreground">High/Very High Effort</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle data-testid="text-recommendations-title">Migration Recommendations</CardTitle>
              <CardDescription>
                Detailed analysis and recommendations for each ODAG configuration
              </CardDescription>
            </div>
            <Button onClick={onExportPlan} data-testid="button-export-plan">
              <Download className="h-4 w-4 mr-2" />
              Export Migration Plan
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <Accordion type="single" collapsible className="w-full">
            {recommendations.map((rec, idx) => (
              <AccordionItem key={rec.odagConfig.id} value={rec.odagConfig.id} data-testid={`accordion-rec-${rec.odagConfig.id}`}>
                <AccordionTrigger className="hover:no-underline">
                  <div className="flex flex-wrap items-center gap-4 text-left">
                    <span className="font-semibold">
                      {rec.odagConfig.selectionAppName} → {rec.odagConfig.templateAppName}
                    </span>
                    <Badge className={effortColors[rec.effortEstimate]}>
                      {rec.effortEstimate} ({rec.effortDays} days)
                    </Badge>
                    <Badge variant="outline">{rec.primaryStrategy}</Badge>
                  </div>
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pt-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <h4 className="text-sm font-semibold mb-2">Current ODAG Configuration</h4>
                      <div className="space-y-1 text-sm text-muted-foreground">
                        <p><span className="font-medium">Data Source:</span> {dataSourceTypes.find(d => d.value === rec.odagConfig.dataSourceType)?.label}</p>
                        <p><span className="font-medium">Use Case:</span> {useCases.find(u => u.value === rec.odagConfig.primaryUseCase)?.label}</p>
                        <p><span className="font-medium">Row Threshold:</span> {rec.odagConfig.minRowThreshold.toLocaleString()} - {rec.odagConfig.maxRowThreshold.toLocaleString()}</p>
                        <p><span className="font-medium">Refresh:</span> {refreshFrequencies.find(f => f.value === rec.odagConfig.refreshFrequency)?.label}</p>
                      </div>
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold mb-2">Recommended Patterns</h4>
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <Badge className="bg-primary">Primary: {rec.primaryStrategy}</Badge>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {rec.secondaryStrategies.map((s, i) => (
                            <Badge key={i} variant="outline" className="text-xs">Alt: {s}</Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <Separator />

                  <div>
                    <h4 className="text-sm font-semibold mb-2 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500" />
                      Key Considerations
                    </h4>
                    <ul className="space-y-1">
                      {rec.considerations.map((c, i) => (
                        <li key={i} className="text-sm text-muted-foreground flex items-start gap-2">
                          <Lightbulb className="h-3 w-3 mt-1 text-yellow-500 shrink-0" />
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h4 className="text-sm font-semibold mb-2 flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500" />
                      Implementation Steps
                    </h4>
                    <ol className="space-y-1">
                      {rec.implementationSteps.map((step, i) => (
                        <li key={i} className="text-sm text-muted-foreground">
                          {i + 1}. {step}
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <Progress value={(idx + 1) / recommendations.length * 100} className="flex-1" />
                    <span className="text-xs text-muted-foreground">
                      {idx + 1} of {recommendations.length}
                    </span>
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </CardContent>
      </Card>
    </div>
  );
}
