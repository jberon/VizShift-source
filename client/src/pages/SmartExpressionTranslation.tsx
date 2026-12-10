import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  Sparkles, 
  Search, 
  Play, 
  Download,
  Copy,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Wand2,
  Code,
  ArrowRight,
  Clock,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Lightbulb
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { csvField } from "@shared/csv";

interface TranslationResult {
  id: string;
  qlikExpression: string;
  daxExpression: string;
  confidenceScore: number;
  complexity: "simple" | "moderate" | "complex";
  translationNotes: string[];
  alternativeTranslations: string[];
  status: "auto_translated" | "needs_review" | "manual_required";
  category: string;
}

const demoTranslations: TranslationResult[] = [
  {
    id: "1",
    qlikExpression: "Sum({<Year={$(vCurrentYear)}>} Revenue)",
    daxExpression: "CALCULATE(SUM(Claims[Revenue]), DATESYTD(Calendar[Date]))",
    confidenceScore: 92,
    complexity: "moderate",
    translationNotes: ["Set analysis converted to CALCULATE with filter", "Variable $(vCurrentYear) mapped to YTD function"],
    alternativeTranslations: ["CALCULATE(SUM(Claims[Revenue]), YEAR(Calendar[Date]) = YEAR(TODAY()))"],
    status: "auto_translated",
    category: "Set Analysis"
  },
  {
    id: "2",
    qlikExpression: "Count(DISTINCT PatientID)",
    daxExpression: "DISTINCTCOUNT(Patients[PatientID])",
    confidenceScore: 99,
    complexity: "simple",
    translationNotes: ["Direct 1:1 mapping available"],
    alternativeTranslations: [],
    status: "auto_translated",
    category: "Aggregation"
  },
  {
    id: "3",
    qlikExpression: "Avg(DischargeDate - AdmitDate)",
    daxExpression: "AVERAGE(Encounters[LengthOfStay])",
    confidenceScore: 85,
    complexity: "simple",
    translationNotes: ["Assumes LengthOfStay calculated column exists", "May need DATEDIFF if using raw dates"],
    alternativeTranslations: ["AVERAGEX(Encounters, DATEDIFF(Encounters[AdmitDate], Encounters[DischargeDate], DAY))"],
    status: "needs_review",
    category: "Date Calculation"
  },
  {
    id: "4",
    qlikExpression: "RangeAvg(Above(Sum(QualityPoints)/Sum(Denominator),0,11))",
    daxExpression: "AVERAGEX(DATESINPERIOD(Calendar[Date], MAX(Calendar[Date]), -12, MONTH), [QualityScore])",
    confidenceScore: 68,
    complexity: "complex",
    translationNotes: ["Above function requires time intelligence in DAX", "Rolling calculation needs DATESINPERIOD", "Verify measure [QualityScore] exists"],
    alternativeTranslations: ["CALCULATE(AVERAGE([QualityScore]), DATESINPERIOD(Calendar[Date], MAX(Calendar[Date]), -12, MONTH))"],
    status: "needs_review",
    category: "Rolling Calculation"
  },
  {
    id: "5",
    qlikExpression: "If(Match(Department, 'ED', 'ICU', 'OR'), 'Critical', 'Standard')",
    daxExpression: "IF(Department[Department] IN {\"ED\", \"ICU\", \"OR\"}, \"Critical\", \"Standard\")",
    confidenceScore: 95,
    complexity: "simple",
    translationNotes: ["Match function converted to IN operator", "Direct string comparison"],
    alternativeTranslations: ["SWITCH(TRUE(), Department[Department] = \"ED\" || Department[Department] = \"ICU\" || Department[Department] = \"OR\", \"Critical\", \"Standard\")"],
    status: "auto_translated",
    category: "Conditional"
  },
  {
    id: "6",
    qlikExpression: "Peek('RunningTotal', -1) + Sum(Amount)",
    daxExpression: "SUMX(FILTER(ALL(Transactions), Transactions[Date] <= MAX(Transactions[Date])), Transactions[Amount])",
    confidenceScore: 45,
    complexity: "complex",
    translationNotes: ["Peek function has no direct DAX equivalent", "Requires running total pattern in DAX", "Consider calculated table approach", "Performance may vary with large datasets"],
    alternativeTranslations: [],
    status: "manual_required",
    category: "Inter-Record"
  }
];

const statusColors = {
  auto_translated: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  needs_review: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  manual_required: "bg-red-500/10 text-red-700 dark:text-red-400"
};

const statusLabels = {
  auto_translated: "Auto Translated",
  needs_review: "Needs Review",
  manual_required: "Manual Required"
};

const complexityColors = {
  simple: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  moderate: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  complex: "bg-red-500/10 text-red-700 dark:text-red-400"
};

export default function SmartExpressionTranslation() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [inputExpression, setInputExpression] = useState("");
  const [isTranslating, setIsTranslating] = useState(false);
  const [translationResult, setTranslationResult] = useState<TranslationResult | null>(null);

  const convertMutation = useMutation({
    mutationFn: async (expression: string) => {
      const res = await apiRequest("POST", "/api/expressions/convert", {
        expression,
        sourceType: "qlik",
        targetType: "dax",
      });
      return res.json();
    },
  });

  const translations = demoTranslations;

  const filteredTranslations = translations.filter((t) => {
    const matchesSearch = 
      t.qlikExpression.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.daxExpression.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === "all" || t.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const autoTranslatedCount = translations.filter(t => t.status === "auto_translated").length;
  const needsReviewCount = translations.filter(t => t.status === "needs_review").length;
  const manualCount = translations.filter(t => t.status === "manual_required").length;
  const avgConfidence = Math.round(translations.reduce((sum, t) => sum + t.confidenceScore, 0) / translations.length);

  const handleTranslate = () => {
    if (!inputExpression.trim()) return;
    
    if (!isDemoMode) {
      setIsTranslating(true);
      convertMutation.mutate(inputExpression, {
        onSuccess: (data: Record<string, unknown>) => {
          const asString = (v: unknown, fallback: string): string => typeof v === "string" ? v : fallback;
          const asNumber = (v: unknown, fallback: number): number => typeof v === "number" ? v : fallback;
          const asStringArray = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
          const complexityVal = asString(data.complexity, "moderate") as "simple" | "moderate" | "complex";
          const statusVal = asString(data.status, "needs_review") as "needs_review" | "manual_required" | "auto_translated";
          setTranslationResult({
            id: "new",
            qlikExpression: inputExpression,
            daxExpression: asString(data.daxExpression ?? data.result, "SUM(Table[Column])"),
            confidenceScore: asNumber(data.confidenceScore ?? data.confidence, 87),
            complexity: complexityVal,
            translationNotes: asStringArray(data.translationNotes ?? data.notes).length ? asStringArray(data.translationNotes ?? data.notes) : ["AI-generated translation"],
            alternativeTranslations: asStringArray(data.alternativeTranslations ?? data.alternatives),
            status: statusVal,
            category: asString(data.category, "Custom"),
          });
          setIsTranslating(false);
        },
        onError: () => {
          setTranslationResult({
            id: "new",
            qlikExpression: inputExpression,
            daxExpression: "Translation failed - please try again",
            confidenceScore: 0,
            complexity: "complex",
            translationNotes: ["API error occurred"],
            alternativeTranslations: [],
            status: "manual_required",
            category: "Error"
          });
          setIsTranslating(false);
        },
      });
    } else {
      setIsTranslating(true);
      setTimeout(() => {
        setTranslationResult({
          id: "new",
          qlikExpression: inputExpression,
          daxExpression: "SUM(Table[Column])",
          confidenceScore: 87,
          complexity: "moderate",
          translationNotes: ["AI-generated translation", "Review recommended for production use"],
          alternativeTranslations: ["CALCULATE(SUM(Table[Column]), FILTER(Table, Table[Condition] = TRUE))"],
          status: "needs_review",
          category: "Custom"
        });
        setIsTranslating(false);
      }, 2000);
    }
  };

  const getConfidenceColor = (score: number) => {
    if (score >= 90) return "text-emerald-600";
    if (score >= 70) return "text-amber-600";
    return "text-red-600";
  };

  const handleExport = () => {
    const headers = ["Qlik Expression", "DAX Expression", "Confidence", "Status", "Complexity", "Notes"];
    const rows = filteredTranslations.map(t => [
      t.qlikExpression,
      t.daxExpression,
      `${t.confidenceScore}%`,
      statusLabels[t.status],
      t.complexity,
      t.translationNotes.join("; ")
    ]);
    const csvContent = [headers.join(","), ...rows.map(row => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `expression-translations-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Sparkles className="h-8 w-8 text-primary" />
            Smart Expression Translation
          </h1>
          <p className="text-muted-foreground mt-1">
            AI-powered Qlik to DAX expression conversion with confidence scores
          </p>
        </div>
        <Button variant="outline" onClick={handleExport} data-testid="button-export-translations">
          <Download className="h-4 w-4 mr-2" />
          Export Translations
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Auto Translated</p>
                <p className="text-2xl font-bold text-emerald-600">{autoTranslatedCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 rounded-lg">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Needs Review</p>
                <p className="text-2xl font-bold text-amber-600">{needsReviewCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <XCircle className="h-5 w-5 text-red-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Manual Required</p>
                <p className="text-2xl font-bold text-red-600">{manualCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Sparkles className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Avg Confidence</p>
                <p className="text-2xl font-bold text-blue-600">{avgConfidence}%</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="translate" className="space-y-4">
        <TabsList>
          <TabsTrigger value="translate" data-testid="tab-translate">
            <Wand2 className="h-4 w-4 mr-2" />
            Translate Expression
          </TabsTrigger>
          <TabsTrigger value="library" data-testid="tab-library">
            <Code className="h-4 w-4 mr-2" />
            Translation Library
          </TabsTrigger>
        </TabsList>

        <TabsContent value="translate" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Wand2 className="h-5 w-5 text-primary" />
                AI Expression Translator
              </CardTitle>
              <CardDescription>
                Enter a Qlik expression and get an AI-powered DAX translation with confidence score
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Qlik Expression</label>
                  <Textarea
                    placeholder="Enter Qlik expression (e.g., Sum({<Year={$(vCurrentYear)}>} Revenue))"
                    value={inputExpression}
                    onChange={(e) => setInputExpression(e.target.value)}
                    className="font-mono min-h-32"
                    data-testid="input-qlik-expression"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">DAX Translation</label>
                  <div className="relative">
                    <Textarea
                      placeholder="AI-generated DAX expression will appear here..."
                      value={translationResult?.daxExpression || ""}
                      readOnly
                      className="font-mono min-h-32 bg-muted/50"
                      data-testid="output-dax-expression"
                    />
                    {translationResult && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute top-2 right-2"
                        onClick={() => navigator.clipboard.writeText(translationResult.daxExpression)}
                        data-testid="button-copy-dax"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-center">
                <Button 
                  onClick={handleTranslate}
                  disabled={isTranslating || !inputExpression.trim()}
                  data-testid="button-translate"
                >
                  {isTranslating ? (
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 mr-2" />
                  )}
                  {isTranslating ? "Translating..." : "Translate with AI"}
                </Button>
              </div>
              
              {translationResult && (
                <div className="space-y-4 pt-4 border-t">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div>
                        <span className="text-sm text-muted-foreground">Confidence Score</span>
                        <div className="flex items-center gap-2">
                          <span className={`text-2xl font-bold ${getConfidenceColor(translationResult.confidenceScore)}`}>
                            {translationResult.confidenceScore}%
                          </span>
                          <Progress value={translationResult.confidenceScore} className="w-24 h-2" />
                        </div>
                      </div>
                      <Badge className={statusColors[translationResult.status]}>
                        {statusLabels[translationResult.status]}
                      </Badge>
                      <Badge className={complexityColors[translationResult.complexity]}>
                        {translationResult.complexity}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" data-testid="button-feedback-good">
                        <ThumbsUp className="h-4 w-4 mr-1" />
                        Good
                      </Button>
                      <Button variant="outline" size="sm" data-testid="button-feedback-bad">
                        <ThumbsDown className="h-4 w-4 mr-1" />
                        Needs Improvement
                      </Button>
                    </div>
                  </div>
                  
                  {translationResult.translationNotes.length > 0 && (
                    <div className="p-3 bg-muted/50 rounded-lg">
                      <div className="flex items-center gap-2 mb-2">
                        <Lightbulb className="h-4 w-4 text-amber-500" />
                        <span className="font-medium text-sm">Translation Notes</span>
                      </div>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        {translationResult.translationNotes.map((note, i) => (
                          <li key={i}>• {note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  
                  {translationResult.alternativeTranslations.length > 0 && (
                    <div>
                      <span className="text-sm font-medium">Alternative Translations</span>
                      <div className="mt-2 space-y-2">
                        {translationResult.alternativeTranslations.map((alt, i) => (
                          <div key={i} className="p-2 border rounded-lg font-mono text-sm flex items-center justify-between">
                            <code>{alt}</code>
                            <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(alt)}>
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="library" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between flex-wrap gap-4">
                <CardTitle className="text-lg">Translation Library</CardTitle>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search expressions..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="pl-9 w-64"
                      data-testid="input-search-library"
                    />
                  </div>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-40" data-testid="select-status-filter">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Status</SelectItem>
                      <SelectItem value="auto_translated">Auto Translated</SelectItem>
                      <SelectItem value="needs_review">Needs Review</SelectItem>
                      <SelectItem value="manual_required">Manual Required</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {filteredTranslations.map((translation) => (
                  <div 
                    key={translation.id} 
                    className="p-4 border rounded-lg"
                    data-testid={`translation-${translation.id}`}
                  >
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline">{translation.category}</Badge>
                        <Badge className={statusColors[translation.status]}>
                          {statusLabels[translation.status]}
                        </Badge>
                        <Badge className={complexityColors[translation.complexity]}>
                          {translation.complexity}
                        </Badge>
                      </div>
                      <div className={`font-bold ${getConfidenceColor(translation.confidenceScore)}`}>
                        {translation.confidenceScore}% confidence
                      </div>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <span className="text-xs text-muted-foreground uppercase">Qlik</span>
                        <div className="mt-1 p-2 bg-muted/50 rounded font-mono text-sm">
                          {translation.qlikExpression}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground uppercase">DAX</span>
                        <div className="mt-1 p-2 bg-primary/5 rounded font-mono text-sm flex items-center justify-between">
                          <code>{translation.daxExpression}</code>
                          <Button 
                            variant="ghost" 
                            size="sm"
                            onClick={() => navigator.clipboard.writeText(translation.daxExpression)}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </div>
                    {translation.translationNotes.length > 0 && (
                      <div className="mt-3 text-sm text-muted-foreground">
                        <Lightbulb className="inline h-3 w-3 mr-1" />
                        {translation.translationNotes[0]}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
