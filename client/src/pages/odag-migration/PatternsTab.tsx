import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Separator } from "@/components/ui/separator";
import {
  AlertTriangle,
  CheckCircle,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import { powerBiPatterns, migrationStrategies } from "./data";

export function PatternsTab() {
  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {powerBiPatterns.map((pattern) => {
          const Icon = pattern.icon;
          return (
            <Card key={pattern.id} data-testid={`card-pattern-${pattern.id}`}>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-md ${pattern.color}`}>
                    <Icon className="h-5 w-5 text-white" />
                  </div>
                  <div>
                    <CardTitle className="text-base">{pattern.name}</CardTitle>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">{pattern.description}</p>
                
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">BEST FOR</p>
                  <div className="flex flex-wrap gap-1">
                    {pattern.bestFor.map((use, idx) => (
                      <Badge key={idx} variant="secondary" className="text-xs">
                        {use}
                      </Badge>
                    ))}
                  </div>
                </div>

                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="features" className="border-none">
                    <AccordionTrigger className="py-2 text-sm">
                      <span className="flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Features
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <ul className="space-y-1">
                        {pattern.features.map((feature, idx) => (
                          <li key={idx} className="text-sm text-muted-foreground flex items-start gap-2">
                            <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                            {feature}
                          </li>
                        ))}
                      </ul>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="limitations" className="border-none">
                    <AccordionTrigger className="py-2 text-sm">
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-yellow-500" />
                        Limitations
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <ul className="space-y-1">
                        {pattern.limitations.map((limitation, idx) => (
                          <li key={idx} className="text-sm text-muted-foreground flex items-start gap-2">
                            <AlertCircle className="h-3 w-3 mt-1 text-yellow-500 shrink-0" />
                            {limitation}
                          </li>
                        ))}
                      </ul>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ArrowRight className="h-5 w-5" />
            Migration Strategy Mapping
          </CardTitle>
          <CardDescription>
            Recommended Power BI patterns based on ODAG use case
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-6">
            {migrationStrategies.map((strategy, idx) => (
              <div key={idx} className="space-y-3">
                <div className="flex items-center gap-3">
                  <Badge variant="outline" className="shrink-0">{strategy.odagUseCase}</Badge>
                  <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  <Badge className="bg-primary shrink-0">{strategy.primaryPattern}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">{strategy.description}</p>
                <div className="pl-4 border-l-2">
                  <p className="text-xs font-medium text-muted-foreground mb-2">IMPLEMENTATION STEPS</p>
                  <ol className="space-y-1">
                    {strategy.steps.map((step, stepIdx) => (
                      <li key={stepIdx} className="text-sm text-muted-foreground">
                        {stepIdx + 1}. {step}
                      </li>
                    ))}
                  </ol>
                </div>
                {idx < migrationStrategies.length - 1 && <Separator className="mt-4" />}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
