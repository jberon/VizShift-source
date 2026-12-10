import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Label } from "@/components/ui/label";
import {
  Play,
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  Code2,
  Search,
  ArrowRight,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type { AnalysisResult } from "./types";
import { ComplexityBadge } from "./ComplexityBadge";

interface AnalyzerTabProps {
  analyzerCode: string;
  setAnalyzerCode: (code: string) => void;
  analysisResult: AnalysisResult | null;
  setAnalysisResult: (result: AnalysisResult | null) => void;
  isAnalyzing: boolean;
  handleAnalyze: () => void;
}

export function AnalyzerTab({
  analyzerCode,
  setAnalyzerCode,
  analysisResult,
  setAnalysisResult,
  isAnalyzing,
  handleAnalyze,
}: AnalyzerTabProps) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="h-5 w-5 text-violet-500" />
              Section Access Code
            </CardTitle>
            <CardDescription>
              Paste your Qlik Section Access script to analyze patterns and complexity
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-80 resize-none mb-4"
              value={analyzerCode}
              onChange={(e) => setAnalyzerCode(e.target.value)}
              placeholder={`Section Access;
LOAD * INLINE [
  ACCESS, USERID, REDUCTION
  USER, DOCTOR@CLINIC.COM, PATIENT_ID
  USER, ADMIN@CLINIC.COM, *
];

Section Application;
LOAD * FROM PatientData.qvd;`}
              data-testid="textarea-analyzer-input"
            />
            <div className="flex gap-2">
              <Button 
                onClick={handleAnalyze}
                disabled={isAnalyzing || !analyzerCode.trim()}
                className="flex-1 bg-violet-600 hover:bg-violet-700"
                data-testid="button-analyze"
              >
                {isAnalyzing ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Analyzing...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Analyze Patterns
                  </>
                )}
              </Button>
              <Button 
                variant="outline"
                onClick={() => { setAnalyzerCode(""); setAnalysisResult(null); }}
                data-testid="button-clear-analyzer"
              >
                Clear
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-violet-500" />
              Analysis Results
            </CardTitle>
            <CardDescription>
              Detected patterns, edge cases, and migration recommendations
            </CardDescription>
          </CardHeader>
          <CardContent>
            {analysisResult ? (
              <ScrollArea className="h-80">
                <div className="space-y-4">
                  <div>
                    <Label className="text-sm font-medium mb-2 block">Complexity Rating</Label>
                    <ComplexityBadge level={analysisResult.complexity} />
                  </div>

                  <div>
                    <Label className="text-sm font-medium mb-2 block flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500" />
                      Detected Patterns ({analysisResult.patterns.length})
                    </Label>
                    <div className="space-y-1">
                      {analysisResult.patterns.map((pattern, idx) => (
                        <div key={idx} className="flex items-center gap-2 p-2 bg-green-500/10 rounded text-sm">
                          <CheckCircle2 className="h-3 w-3 text-green-500" />
                          {pattern}
                        </div>
                      ))}
                      {analysisResult.patterns.length === 0 && (
                        <p className="text-sm text-muted-foreground">No specific patterns detected</p>
                      )}
                    </div>
                  </div>

                  {analysisResult.edgeCases.length > 0 && (
                    <div>
                      <Label className="text-sm font-medium mb-2 block flex items-center gap-2">
                        <ShieldAlert className="h-4 w-4 text-amber-500" />
                        Edge Cases Requiring Special Handling
                      </Label>
                      <div className="space-y-1">
                        {analysisResult.edgeCases.map((edge, idx) => (
                          <div key={idx} className="flex items-start gap-2 p-2 bg-amber-500/10 rounded text-sm">
                            <AlertTriangle className="h-3 w-3 text-amber-500 mt-0.5" />
                            {edge}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <Label className="text-sm font-medium mb-2 block flex items-center gap-2">
                      <Lightbulb className="h-4 w-4 text-blue-500" />
                      Migration Suggestions
                    </Label>
                    <div className="space-y-1">
                      {analysisResult.suggestions.map((suggestion, idx) => (
                        <div key={idx} className="flex items-start gap-2 p-2 bg-blue-500/10 rounded text-sm">
                          <ArrowRight className="h-3 w-3 text-blue-500 mt-0.5" />
                          {suggestion}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <Label className="text-sm font-medium mb-2 block flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-violet-500" />
                      Recommended Power BI RLS Approach
                    </Label>
                    <div className="p-3 bg-violet-500/10 rounded border border-violet-500/20 text-sm">
                      {analysisResult.rlsApproach}
                    </div>
                  </div>
                </div>
              </ScrollArea>
            ) : (
              <div className="h-80 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <Search className="h-12 w-12 mx-auto mb-4 opacity-20" />
                  <p>Paste Section Access code and click Analyze to see results</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
