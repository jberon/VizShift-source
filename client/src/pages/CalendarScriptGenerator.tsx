import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { CalendarConfig as SharedCalendarConfig, CalendarConversionResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Calendar,
  ArrowRight,
  Copy,
  Download,
  Play,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  BookOpen,
  RefreshCw,
  Zap,
  Settings2,
  Code2,
  FileCode,
  Table2
} from "lucide-react";

const qlikCalendarPatterns = [
  { pattern: "Let vMinDate = Num(MakeDate(...))", description: "Date range variable definition", category: "Date Range" },
  { pattern: "Let vMaxDate = Num(MakeDate(...))", description: "End date variable definition", category: "Date Range" },
  { pattern: "AUTOGENERATE(vMaxDate - vMinDate + 1)", description: "Generate date rows for range", category: "Generation" },
  { pattern: "Date(vMinDate + IterNo() - 1) as Date", description: "Master Calendar date iteration", category: "Generation" },
  { pattern: "Year(Date) as Year", description: "Extract year from date", category: "Date Fields" },
  { pattern: "Month(Date) as Month", description: "Extract month number", category: "Date Fields" },
  { pattern: "MonthName(Date) as MonthName", description: "Month name (e.g., 'Jan 2024')", category: "Date Fields" },
  { pattern: "Dual(Month(Date), Num(Month(Date))) as MonthSort", description: "Month with sort order", category: "Date Fields" },
  { pattern: "Day(Date) as Day", description: "Day of month", category: "Date Fields" },
  { pattern: "WeekDay(Date) as WeekDay", description: "Day of week number", category: "Week Fields" },
  { pattern: "Week(Date) as Week", description: "Week number (Qlik standard)", category: "Week Fields" },
  { pattern: "WeekYear(Date) as WeekYear", description: "Year for week numbering", category: "Week Fields" },
  { pattern: "Ceil(Month(Date)/3) as Quarter", description: "Quarter calculation", category: "Quarter Fields" },
  { pattern: "'Q' & Ceil(Month(Date)/3) as QuarterName", description: "Quarter name (Q1, Q2, etc.)", category: "Quarter Fields" },
  { pattern: "Year(Date) & '-Q' & Ceil(Month(Date)/3) as YearQuarter", description: "Year-Quarter combination", category: "Quarter Fields" },
  { pattern: "Date(MonthStart(Date)) as MonthStart", description: "First day of month", category: "Period Boundaries" },
  { pattern: "Date(MonthEnd(Date)) as MonthEnd", description: "Last day of month", category: "Period Boundaries" },
  { pattern: "Date(YearStart(Date)) as YearStart", description: "First day of year", category: "Period Boundaries" },
  { pattern: "Date(YearEnd(Date)) as YearEnd", description: "Last day of year", category: "Period Boundaries" },
  { pattern: "If(Month(Date)>=7, Year(Date)+1, Year(Date)) as FiscalYear", description: "Fiscal year (July start)", category: "Fiscal Calendar" },
  { pattern: "Mod(Month(Date)+5, 12)+1 as FiscalMonth", description: "Fiscal month number", category: "Fiscal Calendar" },
  { pattern: "Ceil((Mod(Month(Date)+5,12)+1)/3) as FiscalQuarter", description: "Fiscal quarter", category: "Fiscal Calendar" },
  { pattern: "Year(Date) & Num(Month(Date), '00') as YearMonth", description: "Year-Month key", category: "Composite Keys" },
  { pattern: "WeekYear(Date) & Num(Week(Date), '00') as YearWeek", description: "Year-Week key", category: "Composite Keys" },
  { pattern: "Text(Date, 'WWWW') as DayName", description: "Full day name", category: "Date Fields" },
  { pattern: "Text(Date, 'MMM') as MonthShort", description: "Short month name", category: "Date Fields" }
];

const exampleScripts = [
  {
    name: "Basic Master Calendar",
    script: `Let vMinDate = Num(MakeDate(2020, 1, 1));
Let vMaxDate = Num(MakeDate(2025, 12, 31));

MasterCalendar:
LOAD
  Date($(vMinDate) + IterNo() - 1) as Date,
  Year(Date) as Year,
  Month(Date) as Month,
  MonthName(Date) as MonthName,
  Day(Date) as Day,
  WeekDay(Date) as WeekDay,
  Week(Date) as Week,
  'Q' & Ceil(Month(Date)/3) as Quarter
AUTOGENERATE($(vMaxDate) - $(vMinDate) + 1);`,
    description: "Standard date table with basic fields"
  },
  {
    name: "Fiscal Year Calendar",
    script: `Let vMinDate = Num(MakeDate(2020, 1, 1));
Let vMaxDate = Num(MakeDate(2025, 12, 31));

Calendar:
LOAD
  Date,
  Year(Date) as Year,
  Month(Date) as Month,
  If(Month(Date)>=7, Year(Date)+1, Year(Date)) as FiscalYear,
  Mod(Month(Date)+5, 12)+1 as FiscalMonth,
  Ceil((Mod(Month(Date)+5,12)+1)/3) as FiscalQuarter,
  'FY' & If(Month(Date)>=7, Year(Date)+1, Year(Date)) as FiscalYearName;
LOAD
  Date($(vMinDate) + IterNo() - 1) as Date
AUTOGENERATE($(vMaxDate) - $(vMinDate) + 1);`,
    description: "Calendar with fiscal year starting in July"
  },
  {
    name: "ISO Week Calendar",
    script: `TempCalendar:
LOAD
  Date($(vMinDate) + IterNo() - 1) as TempDate
AUTOGENERATE($(vMaxDate) - $(vMinDate) + 1);

Calendar:
LOAD
  TempDate as Date,
  Year(TempDate) as Year,
  Week(TempDate, 0, 1) as ISOWeek,
  WeekYear(TempDate, 0, 1) as ISOWeekYear,
  WeekDay(TempDate, 1) as WeekDayMondayStart
Resident TempCalendar;

DROP TABLE TempCalendar;`,
    description: "Calendar with ISO 8601 week numbering"
  }
];

type CalendarConfig = SharedCalendarConfig;
type ConversionResult = CalendarConversionResult;

export default function CalendarScriptGenerator() {
  const { toast } = useToast();
  const [qlikScript, setQlikScript] = useState("");
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);
  const [activeTab, setActiveTab] = useState("output");
  const [inputMode, setInputMode] = useState<"daterange" | "script">("daterange");
  
  const [config, setConfig] = useState<CalendarConfig>({
    startDate: "2020-01-01",
    endDate: "2030-12-31",
    fiscalYearStartMonth: 7,
    includeIsoWeek: false,
    includeQuarter: true,
    includeFiscalFields: false,
    includeWeekday: true,
    weekStartsOn: "sunday",
    outputFormat: "dax"
  });

  const convertMutation = useMutation({
    mutationFn: async () => {
      const body: { config: CalendarConfig; qlikScript?: string } = { config };
      if (inputMode === "script" && qlikScript) body.qlikScript = qlikScript;
      const res = await apiRequest("POST", "/api/analytics/calendar-generation", body);
      return (await res.json()) as ConversionResult;
    },
    onSuccess: (data) => {
      setConversionResult(data);
      setActiveTab("output");
      toast({ title: "Calendar generated", description: `Generated ${data.fields.length} date fields` });
    },
    onError: (e: Error) => toast({ title: "Generation failed", description: e.message, variant: "destructive" }),
  });

  const handleConvert = () => {
    if (inputMode === "daterange" && (!config.startDate || !config.endDate)) {
      toast({
        title: "Missing date range",
        description: "Please specify both start and end dates",
        variant: "destructive"
      });
      return;
    }
    convertMutation.mutate();
  };
  const isConverting = convertMutation.isPending;

  const loadExample = (example: typeof exampleScripts[0]) => {
    setQlikScript(example.script);
    setInputMode("script");
    setConversionResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Code copied successfully"
    });
  };

  const downloadCode = () => {
    if (!conversionResult) return;
    const extension = config.outputFormat === "powerquery" ? ".pq" : ".dax";
    const blob = new Blob([conversionResult.output], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `date_table${extension}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const categories = Array.from(new Set(qlikCalendarPatterns.map(p => p.category)));

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Calendar className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Calendar Script Generator</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/20">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik Master Calendar patterns to Power BI date tables with DAX or Power Query M
        </p>
      </div>

      <Card className="mb-6 border-violet-500/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Qlik Calendar Pattern Reference
              </CardTitle>
              <CardDescription>
                {qlikCalendarPatterns.length} common Master Calendar patterns
              </CardDescription>
            </div>
            <div className="flex gap-1 flex-wrap">
              {categories.map(cat => (
                <Badge 
                  key={cat} 
                  variant="outline" 
                  className="border-violet-500/30 text-violet-600 dark:text-violet-400"
                  data-testid={`badge-category-${cat.replace(/\s+/g, '-').toLowerCase()}`}
                >
                  {cat}
                </Badge>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {qlikCalendarPatterns.map((pattern, idx) => (
                <div
                  key={idx}
                  className="text-xs p-2 bg-violet-500/5 rounded border border-violet-500/10"
                  data-testid={`pattern-row-${idx + 1}`}
                >
                  <Badge variant="secondary" className="text-[10px] px-1 mb-1 bg-violet-500/10 text-violet-600 dark:text-violet-400">
                    {pattern.category}
                  </Badge>
                  <div className="font-mono text-violet-600 dark:text-violet-400 text-[11px] break-all">
                    {pattern.pattern}
                  </div>
                  <div className="text-muted-foreground mt-1">{pattern.description}</div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <div className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-violet-500" />
                Configuration
              </CardTitle>
              <CardDescription>
                Configure your date table output
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Tabs value={inputMode} onValueChange={(v) => setInputMode(v as "daterange" | "script")}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="daterange" data-testid="tab-daterange">Date Range</TabsTrigger>
                  <TabsTrigger value="script" data-testid="tab-script">Qlik Script</TabsTrigger>
                </TabsList>
                
                <TabsContent value="daterange" className="space-y-4 mt-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="startDate">Start Date</Label>
                      <Input
                        id="startDate"
                        type="date"
                        value={config.startDate}
                        onChange={(e) => setConfig({ ...config, startDate: e.target.value })}
                        data-testid="input-start-date"
                      />
                    </div>
                    <div>
                      <Label htmlFor="endDate">End Date</Label>
                      <Input
                        id="endDate"
                        type="date"
                        value={config.endDate}
                        onChange={(e) => setConfig({ ...config, endDate: e.target.value })}
                        data-testid="input-end-date"
                      />
                    </div>
                  </div>
                </TabsContent>
                
                <TabsContent value="script" className="space-y-4 mt-4">
                  <Textarea
                    className="font-mono text-sm h-32 resize-none"
                    value={qlikScript}
                    onChange={(e) => setQlikScript(e.target.value)}
                    placeholder="Paste your Qlik Master Calendar script here..."
                    data-testid="input-qlik-script"
                  />
                  <div className="flex gap-2 flex-wrap">
                    {exampleScripts.map((example, idx) => (
                      <Button
                        key={idx}
                        variant="outline"
                        size="sm"
                        onClick={() => loadExample(example)}
                        className="text-xs border-violet-500/30 hover:bg-violet-500/10"
                        data-testid={`button-example-${idx + 1}`}
                      >
                        <Lightbulb className="h-3 w-3 mr-1" />
                        {example.name}
                      </Button>
                    ))}
                  </div>
                </TabsContent>
              </Tabs>

              <div>
                <Label>Output Format</Label>
                <Select
                  value={config.outputFormat}
                  onValueChange={(v) => setConfig({ ...config, outputFormat: v as CalendarConfig["outputFormat"] })}
                >
                  <SelectTrigger data-testid="select-output-format">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="dax" data-testid="option-dax">
                      <div className="flex items-center gap-2">
                        <Code2 className="h-4 w-4" />
                        DAX CALENDAR + Calculated Columns
                      </div>
                    </SelectItem>
                    <SelectItem value="powerquery" data-testid="option-powerquery">
                      <div className="flex items-center gap-2">
                        <FileCode className="h-4 w-4" />
                        Power Query M Date Table
                      </div>
                    </SelectItem>
                    <SelectItem value="calendarauto" data-testid="option-calendarauto">
                      <div className="flex items-center gap-2">
                        <Zap className="h-4 w-4" />
                        CALENDARAUTO Guidance
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Week Starts On</Label>
                <Select
                  value={config.weekStartsOn}
                  onValueChange={(v) => setConfig({ ...config, weekStartsOn: v as "sunday" | "monday" })}
                >
                  <SelectTrigger data-testid="select-week-start">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sunday">Sunday</SelectItem>
                    <SelectItem value="monday">Monday (ISO Standard)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="flex items-center justify-between space-x-2">
                  <Label htmlFor="includeQuarter" className="text-sm">Quarters</Label>
                  <Switch
                    id="includeQuarter"
                    checked={config.includeQuarter}
                    onCheckedChange={(v) => setConfig({ ...config, includeQuarter: v })}
                    data-testid="switch-quarters"
                  />
                </div>
                <div className="flex items-center justify-between space-x-2">
                  <Label htmlFor="includeWeekday" className="text-sm">Week Fields</Label>
                  <Switch
                    id="includeWeekday"
                    checked={config.includeWeekday}
                    onCheckedChange={(v) => setConfig({ ...config, includeWeekday: v })}
                    data-testid="switch-weekday"
                  />
                </div>
                <div className="flex items-center justify-between space-x-2">
                  <Label htmlFor="includeIsoWeek" className="text-sm">ISO Week</Label>
                  <Switch
                    id="includeIsoWeek"
                    checked={config.includeIsoWeek}
                    onCheckedChange={(v) => setConfig({ ...config, includeIsoWeek: v })}
                    data-testid="switch-iso-week"
                  />
                </div>
                <div className="flex items-center justify-between space-x-2">
                  <Label htmlFor="includeFiscal" className="text-sm">Fiscal Year</Label>
                  <Switch
                    id="includeFiscal"
                    checked={config.includeFiscalFields}
                    onCheckedChange={(v) => setConfig({ ...config, includeFiscalFields: v })}
                    data-testid="switch-fiscal"
                  />
                </div>
              </div>

              {config.includeFiscalFields && (
                <div>
                  <Label>Fiscal Year Start Month</Label>
                  <Select
                    value={String(config.fiscalYearStartMonth)}
                    onValueChange={(v) => setConfig({ ...config, fiscalYearStartMonth: parseInt(v) })}
                  >
                    <SelectTrigger data-testid="select-fiscal-month">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">January</SelectItem>
                      <SelectItem value="2">February</SelectItem>
                      <SelectItem value="3">March</SelectItem>
                      <SelectItem value="4">April</SelectItem>
                      <SelectItem value="5">May</SelectItem>
                      <SelectItem value="6">June</SelectItem>
                      <SelectItem value="7">July</SelectItem>
                      <SelectItem value="8">August</SelectItem>
                      <SelectItem value="9">September</SelectItem>
                      <SelectItem value="10">October</SelectItem>
                      <SelectItem value="11">November</SelectItem>
                      <SelectItem value="12">December</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              <Button
                onClick={handleConvert}
                disabled={isConverting}
                className="w-full bg-violet-600 hover:bg-violet-700"
                data-testid="button-generate"
              >
                {isConverting ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Generate Date Table
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>

        <Card className="border-violet-500/20">
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="flex items-center gap-2">
                <Table2 className="h-5 w-5 text-violet-500" />
                Generated Output
              </CardTitle>
              {conversionResult && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyToClipboard(conversionResult.output)}
                    className="border-violet-500/30 hover:bg-violet-500/10"
                    data-testid="button-copy"
                  >
                    <Copy className="h-4 w-4 mr-1" />
                    Copy
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={downloadCode}
                    className="border-violet-500/30 hover:bg-violet-500/10"
                    data-testid="button-download"
                  >
                    <Download className="h-4 w-4 mr-1" />
                    Export
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {conversionResult ? (
              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="output" data-testid="tab-output">Output</TabsTrigger>
                  <TabsTrigger value="fields" data-testid="tab-fields">Fields ({conversionResult.fields.length})</TabsTrigger>
                  <TabsTrigger value="info" data-testid="tab-info">Info</TabsTrigger>
                </TabsList>
                
                <TabsContent value="output" className="mt-4">
                  <ScrollArea className="h-80">
                    <pre className="font-mono text-sm bg-violet-500/5 p-4 rounded border border-violet-500/10 whitespace-pre-wrap" data-testid="output-code">
                      {conversionResult.output}
                    </pre>
                  </ScrollArea>
                </TabsContent>
                
                <TabsContent value="fields" className="mt-4">
                  <ScrollArea className="h-80">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                      {conversionResult.fields.map((field, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-2 p-2 bg-violet-500/5 rounded border border-violet-500/10"
                          data-testid={`field-${field.toLowerCase()}`}
                        >
                          <CheckCircle2 className="h-4 w-4 text-violet-500" />
                          <span className="font-mono text-sm">{field}</span>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </TabsContent>
                
                <TabsContent value="info" className="mt-4">
                  <ScrollArea className="h-80">
                    <div className="space-y-4">
                      {conversionResult.patternsRecognized.length > 0 && (
                        <div>
                          <h4 className="font-medium mb-2 flex items-center gap-2">
                            <Info className="h-4 w-4 text-violet-500" />
                            Patterns Applied
                          </h4>
                          <div className="flex flex-wrap gap-2">
                            {conversionResult.patternsRecognized.map((pattern, idx) => (
                              <Badge 
                                key={idx} 
                                variant="secondary"
                                className="bg-violet-500/10 text-violet-600 dark:text-violet-400"
                                data-testid={`pattern-applied-${idx + 1}`}
                              >
                                {pattern}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                      
                      {conversionResult.warnings.length > 0 && (
                        <div>
                          <h4 className="font-medium mb-2 flex items-center gap-2">
                            <AlertTriangle className="h-4 w-4 text-amber-500" />
                            Warnings
                          </h4>
                          <div className="space-y-2">
                            {conversionResult.warnings.map((warning, idx) => (
                              <div
                                key={idx}
                                className="flex items-start gap-2 p-2 bg-amber-500/10 rounded border border-amber-500/20 text-sm"
                                data-testid={`warning-${idx + 1}`}
                              >
                                <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                                <span>{warning}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </ScrollArea>
                </TabsContent>
              </Tabs>
            ) : (
              <div className="h-80 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <Calendar className="h-12 w-12 mx-auto mb-4 text-violet-500/30" />
                  <p>Configure options and click "Generate Date Table"</p>
                  <p className="text-sm">to create your Power BI calendar</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="h-5 w-5 text-violet-500" />
            Migration Tips
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-violet-500/5 rounded border border-violet-500/10">
              <h4 className="font-medium mb-2 text-violet-600 dark:text-violet-400">Qlik AUTOGENERATE</h4>
              <p className="text-sm text-muted-foreground">
                In Power BI, use DAX CALENDAR() or CALENDARAUTO() to generate date rows. 
                CALENDAR takes explicit dates, CALENDARAUTO detects from your data model.
              </p>
            </div>
            <div className="p-4 bg-violet-500/5 rounded border border-violet-500/10">
              <h4 className="font-medium mb-2 text-violet-600 dark:text-violet-400">Dual Values</h4>
              <p className="text-sm text-muted-foreground">
                Qlik's Dual() for sorting isn't needed in Power BI. Create separate sort columns 
                or use Format strings to control display while maintaining sort order.
              </p>
            </div>
            <div className="p-4 bg-violet-500/5 rounded border border-violet-500/10">
              <h4 className="font-medium mb-2 text-violet-600 dark:text-violet-400">Mark as Date Table</h4>
              <p className="text-sm text-muted-foreground">
                After creating your date table, mark it as a Date Table in Power BI to enable 
                Time Intelligence functions like SAMEPERIODLASTYEAR, TOTALYTD, etc.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
