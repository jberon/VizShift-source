import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  Code2,
  TestTube2,
  Lightbulb,
  ChevronRight,
  ChevronDown,
  Copy,
  Eye,
  PlayCircle,
  RefreshCw,
  Sparkles
} from "lucide-react";

export interface ConversionStep {
  step: number;
  description: string;
  before: string;
  after: string;
}

export interface ConfidenceFactors {
  patternMatch: number;
  complexity: number;
  validation: number;
}

export interface TestResult {
  name: string;
  status: "pass" | "fail" | "pending";
  message?: string;
  expectedValue?: string;
  actualValue?: string;
}

export interface SimilarPattern {
  id: string;
  qlikExpression: string;
  daxExpression: string;
  confidence: number;
}

export interface ExplainValidatePanelProps {
  originalExpression: string;
  convertedExpression: string;
  confidenceScore: number;
  confidenceLevel: "high" | "medium" | "low" | "manual";
  confidenceFactors: ConfidenceFactors;
  conversionSteps: ConversionStep[];
  warnings: string[];
  testResults?: TestResult[];
  similarPatterns?: SimilarPattern[];
  onRunTests?: () => void;
  onApplyPattern?: (pattern: SimilarPattern) => void;
  isLoading?: boolean;
}

export function ExplainValidatePanel({
  originalExpression,
  convertedExpression,
  confidenceScore,
  confidenceLevel,
  confidenceFactors,
  conversionSteps,
  warnings,
  testResults = [],
  similarPatterns = [],
  onRunTests,
  onApplyPattern,
  isLoading = false
}: ExplainValidatePanelProps) {
  const [expandedSteps, setExpandedSteps] = useState<number[]>([]);
  const [activeTab, setActiveTab] = useState("diff");

  const toggleStep = (step: number) => {
    setExpandedSteps(prev =>
      prev.includes(step) ? prev.filter(s => s !== step) : [...prev, step]
    );
  };

  const getConfidenceColor = (level: typeof confidenceLevel) => {
    switch (level) {
      case "high": return "bg-green-500/10 text-green-600 dark:text-green-400 border-green-200";
      case "medium": return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-200";
      case "low": return "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-200";
      case "manual": return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-200";
    }
  };

  const getConfidenceIcon = (level: typeof confidenceLevel) => {
    switch (level) {
      case "high": return <CheckCircle2 className="h-4 w-4" />;
      case "medium": return <AlertTriangle className="h-4 w-4" />;
      case "low": return <AlertTriangle className="h-4 w-4" />;
      case "manual": return <XCircle className="h-4 w-4" />;
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const passedTests = testResults.filter(t => t.status === "pass").length;
  const failedTests = testResults.filter(t => t.status === "fail").length;

  return (
    <Card className="h-full flex flex-col" data-testid="explain-validate-panel">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-lg flex items-center gap-2">
            <Eye className="h-5 w-5" />
            Explain & Validate
          </CardTitle>
          <Badge className={`${getConfidenceColor(confidenceLevel)} flex items-center gap-1`}>
            {getConfidenceIcon(confidenceLevel)}
            {confidenceScore}% {confidenceLevel}
          </Badge>
        </div>
        <CardDescription>
          Review conversion details, confidence factors, and validation results
        </CardDescription>
      </CardHeader>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col">
        <div className="px-4">
          <TabsList className="w-full">
            <TabsTrigger value="diff" className="flex-1" data-testid="tab-diff">
              <Code2 className="h-4 w-4 mr-1" />
              Diff
            </TabsTrigger>
            <TabsTrigger value="confidence" className="flex-1" data-testid="tab-confidence">
              <Sparkles className="h-4 w-4 mr-1" />
              Confidence
            </TabsTrigger>
            <TabsTrigger value="tests" className="flex-1" data-testid="tab-tests">
              <TestTube2 className="h-4 w-4 mr-1" />
              Tests
              {testResults.length > 0 && (
                <Badge variant="outline" className="ml-1 h-5 px-1 text-xs">
                  {passedTests}/{testResults.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="patterns" className="flex-1" data-testid="tab-patterns">
              <Lightbulb className="h-4 w-4 mr-1" />
              Similar
            </TabsTrigger>
          </TabsList>
        </div>

        <CardContent className="flex-1 overflow-hidden pt-4">
          <TabsContent value="diff" className="h-full m-0">
            <ScrollArea className="h-[400px]">
              <div className="space-y-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h4 className="text-sm font-medium text-red-600 dark:text-red-400">Original (Qlik)</h4>
                    <Button variant="ghost" size="sm" onClick={() => copyToClipboard(originalExpression)} data-testid="button-copy-original">
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="bg-red-50 dark:bg-red-950/30 p-3 rounded-md border border-red-200 dark:border-red-800">
                    <code className="text-sm font-mono whitespace-pre-wrap break-all text-red-800 dark:text-red-200">
                      {originalExpression}
                    </code>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h4 className="text-sm font-medium text-green-600 dark:text-green-400">Converted (DAX)</h4>
                    <Button variant="ghost" size="sm" onClick={() => copyToClipboard(convertedExpression)} data-testid="button-copy-converted">
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  <div className="bg-green-50 dark:bg-green-950/30 p-3 rounded-md border border-green-200 dark:border-green-800">
                    <code className="text-sm font-mono whitespace-pre-wrap break-all text-green-800 dark:text-green-200">
                      {convertedExpression}
                    </code>
                  </div>
                </div>

                {warnings.length > 0 && (
                  <div>
                    <h4 className="text-sm font-medium mb-2 flex items-center gap-1 text-yellow-600 dark:text-yellow-400">
                      <AlertTriangle className="h-4 w-4" />
                      Warnings ({warnings.length})
                    </h4>
                    <div className="space-y-2">
                      {warnings.map((warning, idx) => (
                        <div
                          key={idx}
                          className="bg-yellow-50 dark:bg-yellow-950/30 p-2 rounded-md border border-yellow-200 dark:border-yellow-800 text-sm"
                        >
                          {warning}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <Separator />

                <div>
                  <h4 className="text-sm font-medium mb-2">Conversion Steps</h4>
                  <div className="space-y-2">
                    {conversionSteps.map((step) => (
                      <div
                        key={step.step}
                        className="border rounded-md overflow-hidden"
                      >
                        <Button
                          variant="ghost"
                          className="w-full p-2 h-auto flex items-center justify-between text-left"
                          onClick={() => toggleStep(step.step)}
                          data-testid={`button-step-toggle-${step.step}`}
                        >
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="h-5 w-5 p-0 flex items-center justify-center text-xs">
                              {step.step}
                            </Badge>
                            <span className="text-sm">{step.description}</span>
                          </div>
                          {expandedSteps.includes(step.step) ? (
                            <ChevronDown className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          )}
                        </Button>
                        {expandedSteps.includes(step.step) && (
                          <div className="p-2 border-t bg-muted/30 space-y-2">
                            <div>
                              <span className="text-xs text-muted-foreground">Before:</span>
                              <code className="block text-xs font-mono bg-background p-1 rounded mt-1 break-all">
                                {step.before}
                              </code>
                            </div>
                            <div>
                              <span className="text-xs text-muted-foreground">After:</span>
                              <code className="block text-xs font-mono bg-background p-1 rounded mt-1 break-all">
                                {step.after}
                              </code>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </ScrollArea>
          </TabsContent>

          <TabsContent value="confidence" className="h-full m-0">
            <ScrollArea className="h-[400px]">
              <div className="space-y-6">
                <div className="text-center py-4">
                  <div className={`inline-flex items-center justify-center w-20 h-20 rounded-full ${getConfidenceColor(confidenceLevel)} border-2`}>
                    <span className="text-2xl font-bold">{confidenceScore}%</span>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">Overall Confidence</p>
                </div>

                <div className="space-y-4">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-medium">Pattern Match</span>
                      <span className="text-sm text-muted-foreground">{confidenceFactors.patternMatch}%</span>
                    </div>
                    <Progress value={confidenceFactors.patternMatch} className="h-2" />
                    <p className="text-xs text-muted-foreground mt-1">
                      How well the expression matches known conversion patterns
                    </p>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-medium">Complexity Score</span>
                      <span className="text-sm text-muted-foreground">{confidenceFactors.complexity}%</span>
                    </div>
                    <Progress value={confidenceFactors.complexity} className="h-2" />
                    <p className="text-xs text-muted-foreground mt-1">
                      Inverse of expression complexity (simpler = higher score)
                    </p>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-medium">Validation Score</span>
                      <span className="text-sm text-muted-foreground">{confidenceFactors.validation}%</span>
                    </div>
                    <Progress value={confidenceFactors.validation} className="h-2" />
                    <p className="text-xs text-muted-foreground mt-1">
                      Syntax validation and completeness check
                    </p>
                  </div>
                </div>

                <Separator />

                <div>
                  <h4 className="text-sm font-medium mb-3">Confidence Level Guide</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex items-start gap-2">
                      <Badge className="bg-green-500/10 text-green-600">High</Badge>
                      <span className="text-muted-foreground">85%+ - Safe to use directly</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <Badge className="bg-yellow-500/10 text-yellow-600">Medium</Badge>
                      <span className="text-muted-foreground">65-84% - Review recommended</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <Badge className="bg-orange-500/10 text-orange-600">Low</Badge>
                      <span className="text-muted-foreground">40-64% - Manual verification needed</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <Badge className="bg-red-500/10 text-red-600">Manual</Badge>
                      <span className="text-muted-foreground">&lt;40% - Requires manual conversion</span>
                    </div>
                  </div>
                </div>
              </div>
            </ScrollArea>
          </TabsContent>

          <TabsContent value="tests" className="h-full m-0">
            <ScrollArea className="h-[400px]">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-medium">Validation Tests</h4>
                    <p className="text-xs text-muted-foreground">
                      {passedTests} passed, {failedTests} failed, {testResults.filter(t => t.status === "pending").length} pending
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={onRunTests}
                    disabled={isLoading}
                    data-testid="button-run-tests"
                  >
                    {isLoading ? (
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <PlayCircle className="h-4 w-4 mr-2" />
                    )}
                    Run Tests
                  </Button>
                </div>

                {testResults.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <TestTube2 className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p className="text-sm">No tests run yet</p>
                    <p className="text-xs">Click "Run Tests" to validate the conversion</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {testResults.map((test, idx) => (
                      <div
                        key={idx}
                        className={`p-3 rounded-md border ${
                          test.status === "pass"
                            ? "bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800"
                            : test.status === "fail"
                            ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800"
                            : "bg-muted/30 border-border"
                        }`}
                        data-testid={`test-result-${idx}`}
                      >
                        <div className="flex items-start gap-2">
                          {test.status === "pass" ? (
                            <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5" />
                          ) : test.status === "fail" ? (
                            <XCircle className="h-4 w-4 text-red-600 dark:text-red-400 mt-0.5" />
                          ) : (
                            <div className="h-4 w-4 rounded-full border-2 border-muted-foreground/30 mt-0.5" />
                          )}
                          <div className="flex-1">
                            <p className="text-sm font-medium">{test.name}</p>
                            {test.message && (
                              <p className="text-xs text-muted-foreground mt-1">{test.message}</p>
                            )}
                            {test.status === "fail" && test.expectedValue && (
                              <div className="mt-2 text-xs space-y-1">
                                <div>
                                  <span className="text-muted-foreground">Expected: </span>
                                  <code className="bg-background px-1 rounded">{test.expectedValue}</code>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Actual: </span>
                                  <code className="bg-background px-1 rounded">{test.actualValue}</code>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>
          </TabsContent>

          <TabsContent value="patterns" className="h-full m-0">
            <ScrollArea className="h-[400px]">
              <div className="space-y-4">
                <div>
                  <h4 className="text-sm font-medium">Similar Patterns</h4>
                  <p className="text-xs text-muted-foreground">
                    Previously converted expressions with similar structure
                  </p>
                </div>

                {similarPatterns.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <Lightbulb className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p className="text-sm">No similar patterns found</p>
                    <p className="text-xs">The pattern library will grow as you convert more expressions</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {similarPatterns.map((pattern) => (
                      <div
                        key={pattern.id}
                        className="p-3 rounded-md border hover-elevate"
                        data-testid={`pattern-${pattern.id}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                          <Badge variant="outline" className="text-xs">
                            {pattern.confidence}% match
                          </Badge>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onApplyPattern?.(pattern)}
                            className="h-6 text-xs"
                          >
                            Apply
                          </Button>
                        </div>
                        <div className="space-y-2">
                          <div>
                            <span className="text-xs text-muted-foreground">Qlik:</span>
                            <code className="block text-xs font-mono bg-muted/50 p-1 rounded mt-1 break-all">
                              {pattern.qlikExpression}
                            </code>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground">DAX:</span>
                            <code className="block text-xs font-mono bg-muted/50 p-1 rounded mt-1 break-all">
                              {pattern.daxExpression}
                            </code>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>
          </TabsContent>
        </CardContent>
      </Tabs>
    </Card>
  );
}
