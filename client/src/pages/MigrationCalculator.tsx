import { useState } from "react";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  Calculator, 
  Clock, 
  DollarSign, 
  TrendingUp, 
  Users, 
  BarChart3, 
  CheckCircle2, 
  ArrowRight, 
  ArrowLeft,
  FileStack,
  Zap,
  Target,
  PieChart,
  Calendar,
  Building2,
  Sparkles
} from "lucide-react";

interface CalculatorInputs {
  totalApps: number;
  simpleApps: number;
  mediumApps: number;
  complexApps: number;
  teamSize: number;
  hourlyRate: number;
  currentMaintenanceHours: number;
  targetTimelineMonths: number;
  hasDedicatedTeam: boolean;
  parallelWorkstreams: number;
}

interface CalculatorResults {
  manualEffortHours: number;
  automatedEffortHours: number;
  timeSavedHours: number;
  timeSavedPercent: number;
  manualCost: number;
  automatedCost: number;
  costSavings: number;
  roiPercent: number;
  manualTimelineMonths: number;
  automatedTimelineMonths: number;
  timelineReduction: number;
  weeklyCapacity: number;
  appsPerMonth: number;
  breakdownByComplexity: {
    simple: { count: number; hours: number; automatedHours: number };
    medium: { count: number; hours: number; automatedHours: number };
    complex: { count: number; hours: number; automatedHours: number };
  };
}

const EFFORT_HOURS = {
  simple: { manual: 40, automated: 8 },
  medium: { manual: 120, automated: 30 },
  complex: { manual: 320, automated: 80 },
};

function calculateResults(inputs: CalculatorInputs): CalculatorResults {
  const simpleManual = inputs.simpleApps * EFFORT_HOURS.simple.manual;
  const mediumManual = inputs.mediumApps * EFFORT_HOURS.medium.manual;
  const complexManual = inputs.complexApps * EFFORT_HOURS.complex.manual;
  const manualEffortHours = simpleManual + mediumManual + complexManual;

  const simpleAutomated = inputs.simpleApps * EFFORT_HOURS.simple.automated;
  const mediumAutomated = inputs.mediumApps * EFFORT_HOURS.medium.automated;
  const complexAutomated = inputs.complexApps * EFFORT_HOURS.complex.automated;
  const automatedEffortHours = simpleAutomated + mediumAutomated + complexAutomated;

  const timeSavedHours = manualEffortHours - automatedEffortHours;
  const timeSavedPercent = manualEffortHours > 0 ? (timeSavedHours / manualEffortHours) * 100 : 0;

  const manualCost = manualEffortHours * inputs.hourlyRate;
  const automatedCost = automatedEffortHours * inputs.hourlyRate;
  const costSavings = manualCost - automatedCost;
  const roiPercent = automatedCost > 0 ? (costSavings / automatedCost) * 100 : 0;

  const weeklyCapacity = inputs.teamSize * 32 * inputs.parallelWorkstreams;
  const manualTimelineMonths = weeklyCapacity > 0 ? Math.ceil(manualEffortHours / weeklyCapacity / 4.33) : 0;
  const automatedTimelineMonths = weeklyCapacity > 0 ? Math.ceil(automatedEffortHours / weeklyCapacity / 4.33) : 0;
  const timelineReduction = manualTimelineMonths - automatedTimelineMonths;

  const appsPerMonth = automatedTimelineMonths > 0 ? Math.round(inputs.totalApps / automatedTimelineMonths) : 0;

  return {
    manualEffortHours,
    automatedEffortHours,
    timeSavedHours,
    timeSavedPercent,
    manualCost,
    automatedCost,
    costSavings,
    roiPercent,
    manualTimelineMonths,
    automatedTimelineMonths,
    timelineReduction,
    weeklyCapacity,
    appsPerMonth,
    breakdownByComplexity: {
      simple: { count: inputs.simpleApps, hours: simpleManual, automatedHours: simpleAutomated },
      medium: { count: inputs.mediumApps, hours: mediumManual, automatedHours: mediumAutomated },
      complex: { count: inputs.complexApps, hours: complexManual, automatedHours: complexAutomated },
    },
  };
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.round(value));
}

export default function MigrationCalculator() {
  const [step, setStep] = useState(1);
  const [showResults, setShowResults] = useState(false);
  const [inputs, setInputs] = useState<CalculatorInputs>({
    totalApps: 100,
    simpleApps: 50,
    mediumApps: 35,
    complexApps: 15,
    teamSize: 5,
    hourlyRate: 150,
    currentMaintenanceHours: 200,
    targetTimelineMonths: 12,
    hasDedicatedTeam: true,
    parallelWorkstreams: 2,
  });

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<{
    step: number;
    showResults: boolean;
    inputs: CalculatorInputs;
  }>({
    toolKey: "migration-calculator",
    state: { step, showResults, inputs },
    restore: (saved) => {
      if (typeof saved.step === "number") setStep(Math.min(Math.max(1, saved.step), 3));
      setShowResults(!!saved.showResults);
      if (saved.inputs) setInputs((prev) => ({ ...prev, ...saved.inputs }));
    },
  });

  const results = calculateResults(inputs);

  const updateInput = (key: keyof CalculatorInputs, value: number | boolean) => {
    setInputs(prev => {
      const updated = { ...prev, [key]: value };
      if (key === "totalApps") {
        const total = value as number;
        updated.simpleApps = Math.round(total * 0.5);
        updated.mediumApps = Math.round(total * 0.35);
        updated.complexApps = total - updated.simpleApps - updated.mediumApps;
      }
      return updated;
    });
  };

  const handleCalculate = () => {
    setShowResults(true);
  };

  const totalComplexityApps = inputs.simpleApps + inputs.mediumApps + inputs.complexApps;
  const complexityDistribution = {
    simple: totalComplexityApps > 0 ? (inputs.simpleApps / totalComplexityApps) * 100 : 0,
    medium: totalComplexityApps > 0 ? (inputs.mediumApps / totalComplexityApps) * 100 : 0,
    complex: totalComplexityApps > 0 ? (inputs.complexApps / totalComplexityApps) * 100 : 0,
  };

  if (showResults) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Sparkles className="h-6 w-6 text-primary" />
              Migration Assessment Results
            </h1>
            <p className="text-muted-foreground mt-1">
              Your personalized Qlik to Power BI migration analysis
            </p>
          </div>
          <div className="flex items-center gap-3">
            <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
            <Button variant="outline" onClick={() => setShowResults(false)} data-testid="button-recalculate">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Recalculate
            </Button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <Card className="border-green-500/50 bg-green-500/5">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1">
                <Clock className="h-4 w-4" />
                Time Saved
              </CardDescription>
              <CardTitle className="text-3xl text-green-600 dark:text-green-400">
                {Math.round(results.timeSavedPercent)}%
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                {formatNumber(results.timeSavedHours)} hours saved
              </p>
            </CardContent>
          </Card>

          <Card className="border-blue-500/50 bg-blue-500/5">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1">
                <DollarSign className="h-4 w-4" />
                Cost Savings
              </CardDescription>
              <CardTitle className="text-3xl text-blue-600 dark:text-blue-400">
                {formatCurrency(results.costSavings)}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                vs. manual migration
              </p>
            </CardContent>
          </Card>

          <Card className="border-purple-500/50 bg-purple-500/5">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1">
                <TrendingUp className="h-4 w-4" />
                ROI
              </CardDescription>
              <CardTitle className="text-3xl text-purple-600 dark:text-purple-400">
                {formatNumber(results.roiPercent)}%
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Return on investment
              </p>
            </CardContent>
          </Card>

          <Card className="border-amber-500/50 bg-amber-500/5">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1">
                <Calendar className="h-4 w-4" />
                Timeline Reduction
              </CardDescription>
              <CardTitle className="text-3xl text-amber-600 dark:text-amber-400">
                {results.timelineReduction} months
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Faster delivery
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                Effort Comparison
              </CardTitle>
              <CardDescription>Manual vs. Automated migration effort</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span>Manual Migration</span>
                  <span className="font-medium">{formatNumber(results.manualEffortHours)} hours</span>
                </div>
                <Progress value={100} className="h-4 bg-red-100 dark:bg-red-900/30" />
              </div>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span>With VizShift</span>
                  <span className="font-medium">{formatNumber(results.automatedEffortHours)} hours</span>
                </div>
                <Progress 
                  value={(results.automatedEffortHours / results.manualEffortHours) * 100} 
                  className="h-4" 
                />
              </div>
              <div className="pt-4 border-t">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Effort Reduction</span>
                  <Badge variant="secondary" className="text-lg px-3 py-1">
                    {Math.round(results.timeSavedPercent)}% Less Work
                  </Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PieChart className="h-5 w-5" />
                Complexity Breakdown
              </CardTitle>
              <CardDescription>Effort by app complexity level</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {[
                { label: "Simple", data: results.breakdownByComplexity.simple, color: "bg-green-500" },
                { label: "Medium", data: results.breakdownByComplexity.medium, color: "bg-amber-500" },
                { label: "Complex", data: results.breakdownByComplexity.complex, color: "bg-red-500" },
              ].map(({ label, data, color }) => (
                <div key={label} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <div className={`w-3 h-3 rounded-full ${color}`} />
                      {label} ({data.count} apps)
                    </span>
                    <span className="text-muted-foreground">
                      {formatNumber(data.hours)}h → {formatNumber(data.automatedHours)}h
                    </span>
                  </div>
                  <div className="flex gap-1 h-2">
                    <div 
                      className={`${color} rounded-l`}
                      style={{ width: `${(data.automatedHours / data.hours) * 100}%` }}
                    />
                    <div 
                      className={`${color}/30 rounded-r flex-1`}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5" />
                Timeline Projection
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">Manual Timeline</span>
                <span className="font-medium">{results.manualTimelineMonths} months</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">With VizShift</span>
                <span className="font-medium text-primary">{results.automatedTimelineMonths} months</span>
              </div>
              <div className="flex justify-between items-center py-2">
                <span className="text-muted-foreground">Apps per Month</span>
                <span className="font-medium">{results.appsPerMonth}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <DollarSign className="h-5 w-5" />
                Cost Analysis
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">Manual Cost</span>
                <span className="font-medium text-red-500">{formatCurrency(results.manualCost)}</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">Automated Cost</span>
                <span className="font-medium text-green-500">{formatCurrency(results.automatedCost)}</span>
              </div>
              <div className="flex justify-between items-center py-2">
                <span className="text-muted-foreground">Your Savings</span>
                <Badge className="bg-green-500">{formatCurrency(results.costSavings)}</Badge>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5" />
                Team Capacity
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">Team Size</span>
                <span className="font-medium">{inputs.teamSize} people</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b">
                <span className="text-muted-foreground">Weekly Capacity</span>
                <span className="font-medium">{formatNumber(results.weeklyCapacity)} hours</span>
              </div>
              <div className="flex justify-between items-center py-2">
                <span className="text-muted-foreground">Parallel Streams</span>
                <span className="font-medium">{inputs.parallelWorkstreams}</span>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="border-primary/50 bg-primary/5">
          <CardContent className="p-6">
            <div className="flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-full bg-primary/20 flex items-center justify-center">
                  <CheckCircle2 className="h-6 w-6 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg">Ready to Start Your Migration?</h3>
                  <p className="text-muted-foreground">
                    Upload your Qlik files to begin the automated conversion process
                  </p>
                </div>
              </div>
              <Button size="lg" data-testid="button-start-migration">
                Start Migration
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="text-center space-y-2">
        <h1 className="text-3xl font-bold flex items-center justify-center gap-2">
          <Calculator className="h-8 w-8 text-primary" />
          Migration Calculator
        </h1>
        <p className="text-muted-foreground text-lg">
          Estimate your Qlik to Power BI migration effort, timeline, and cost savings
        </p>
        <div className="flex justify-center">
          <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
        </div>
      </div>

      <div className="flex justify-center">
        <div className="flex items-center gap-2">
          {[1, 2, 3].map((s) => (
            <div key={s} className="flex items-center">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center font-medium transition-colors ${
                  s === step
                    ? "bg-primary text-primary-foreground"
                    : s < step
                    ? "bg-primary/20 text-primary"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {s < step ? <CheckCircle2 className="h-5 w-5" /> : s}
              </div>
              {s < 3 && (
                <div className={`w-16 h-1 mx-2 ${s < step ? "bg-primary" : "bg-muted"}`} />
              )}
            </div>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            {step === 1 && "Application Portfolio"}
            {step === 2 && "Complexity Distribution"}
            {step === 3 && "Team & Timeline"}
          </CardTitle>
          <CardDescription>
            {step === 1 && "Tell us about your Qlik environment"}
            {step === 2 && "Estimate the complexity of your applications"}
            {step === 3 && "Configure your team and target timeline"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {step === 1 && (
            <div className="space-y-6">
              <div className="space-y-4">
                <Label className="text-base">Total Number of Qlik Applications</Label>
                <div className="flex items-center gap-4">
                  <Slider
                    value={[inputs.totalApps]}
                    onValueChange={([v]) => updateInput("totalApps", v)}
                    min={1}
                    max={1000}
                    step={1}
                    className="flex-1"
                    data-testid="slider-total-apps"
                  />
                  <Input
                    type="number"
                    value={inputs.totalApps}
                    onChange={(e) => updateInput("totalApps", parseInt(e.target.value) || 0)}
                    className="w-24"
                    data-testid="input-total-apps"
                  />
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Small (1-50)</span>
                  <span>Medium (50-200)</span>
                  <span>Large (200-500)</span>
                  <span>Enterprise (500+)</span>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Organization Type</Label>
                  <Select defaultValue="enterprise">
                    <SelectTrigger data-testid="select-org-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="startup">Startup</SelectItem>
                      <SelectItem value="smb">Small/Medium Business</SelectItem>
                      <SelectItem value="enterprise">Enterprise</SelectItem>
                      <SelectItem value="healthcare">Healthcare</SelectItem>
                      <SelectItem value="finance">Financial Services</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Current BI Platform</Label>
                  <Select defaultValue="qlik-sense">
                    <SelectTrigger data-testid="select-platform">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="qlik-sense">Qlik Sense</SelectItem>
                      <SelectItem value="qlikview">QlikView</SelectItem>
                      <SelectItem value="both">Both Qlik Sense & QlikView</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6">
              <div className="p-4 rounded-lg bg-muted/50">
                <div className="flex items-center justify-between mb-4">
                  <span className="font-medium">Complexity Distribution</span>
                  <span className="text-sm text-muted-foreground">
                    Total: {totalComplexityApps} / {inputs.totalApps} apps
                  </span>
                </div>
                <div className="flex gap-1 h-4 rounded-full overflow-hidden">
                  <div 
                    className="bg-green-500 transition-all"
                    style={{ width: `${complexityDistribution.simple}%` }}
                  />
                  <div 
                    className="bg-amber-500 transition-all"
                    style={{ width: `${complexityDistribution.medium}%` }}
                  />
                  <div 
                    className="bg-red-500 transition-all"
                    style={{ width: `${complexityDistribution.complex}%` }}
                  />
                </div>
              </div>

              <div className="grid gap-6">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full bg-green-500" />
                      Simple Apps
                    </Label>
                    <Badge variant="outline">{EFFORT_HOURS.simple.manual}h manual → {EFFORT_HOURS.simple.automated}h automated</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Basic visualizations, single data source, minimal calculations
                  </p>
                  <div className="flex items-center gap-4">
                    <Slider
                      value={[inputs.simpleApps]}
                      onValueChange={([v]) => setInputs(prev => ({ ...prev, simpleApps: v }))}
                      min={0}
                      max={inputs.totalApps}
                      step={1}
                      className="flex-1"
                      data-testid="slider-simple-apps"
                    />
                    <Input
                      type="number"
                      value={inputs.simpleApps}
                      onChange={(e) => setInputs(prev => ({ ...prev, simpleApps: parseInt(e.target.value) || 0 }))}
                      className="w-20"
                      data-testid="input-simple-apps"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full bg-amber-500" />
                      Medium Apps
                    </Label>
                    <Badge variant="outline">{EFFORT_HOURS.medium.manual}h manual → {EFFORT_HOURS.medium.automated}h automated</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Multiple sheets, 2-5 data sources, set analysis, some master items
                  </p>
                  <div className="flex items-center gap-4">
                    <Slider
                      value={[inputs.mediumApps]}
                      onValueChange={([v]) => setInputs(prev => ({ ...prev, mediumApps: v }))}
                      min={0}
                      max={inputs.totalApps}
                      step={1}
                      className="flex-1"
                      data-testid="slider-medium-apps"
                    />
                    <Input
                      type="number"
                      value={inputs.mediumApps}
                      onChange={(e) => setInputs(prev => ({ ...prev, mediumApps: parseInt(e.target.value) || 0 }))}
                      className="w-20"
                      data-testid="input-medium-apps"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full bg-red-500" />
                      Complex Apps
                    </Label>
                    <Badge variant="outline">{EFFORT_HOURS.complex.manual}h manual → {EFFORT_HOURS.complex.automated}h automated</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Complex load scripts, Section Access, many data sources, heavy calculations
                  </p>
                  <div className="flex items-center gap-4">
                    <Slider
                      value={[inputs.complexApps]}
                      onValueChange={([v]) => setInputs(prev => ({ ...prev, complexApps: v }))}
                      min={0}
                      max={inputs.totalApps}
                      step={1}
                      className="flex-1"
                      data-testid="slider-complex-apps"
                    />
                    <Input
                      type="number"
                      value={inputs.complexApps}
                      onChange={(e) => setInputs(prev => ({ ...prev, complexApps: parseInt(e.target.value) || 0 }))}
                      className="w-20"
                      data-testid="input-complex-apps"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6">
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Migration Team Size</Label>
                  <div className="flex items-center gap-4">
                    <Users className="h-5 w-5 text-muted-foreground" />
                    <Slider
                      value={[inputs.teamSize]}
                      onValueChange={([v]) => updateInput("teamSize", v)}
                      min={1}
                      max={20}
                      step={1}
                      className="flex-1"
                      data-testid="slider-team-size"
                    />
                    <span className="font-medium w-8">{inputs.teamSize}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Parallel Workstreams</Label>
                  <div className="flex items-center gap-4">
                    <Zap className="h-5 w-5 text-muted-foreground" />
                    <Slider
                      value={[inputs.parallelWorkstreams]}
                      onValueChange={([v]) => updateInput("parallelWorkstreams", v)}
                      min={1}
                      max={5}
                      step={1}
                      className="flex-1"
                      data-testid="slider-workstreams"
                    />
                    <span className="font-medium w-8">{inputs.parallelWorkstreams}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Average Hourly Rate ($)</Label>
                  <div className="flex items-center gap-4">
                    <DollarSign className="h-5 w-5 text-muted-foreground" />
                    <Input
                      type="number"
                      value={inputs.hourlyRate}
                      onChange={(e) => updateInput("hourlyRate", parseInt(e.target.value) || 0)}
                      className="flex-1"
                      data-testid="input-hourly-rate"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Target Timeline (months)</Label>
                  <div className="flex items-center gap-4">
                    <Calendar className="h-5 w-5 text-muted-foreground" />
                    <Input
                      type="number"
                      value={inputs.targetTimelineMonths}
                      onChange={(e) => updateInput("targetTimelineMonths", parseInt(e.target.value) || 0)}
                      className="flex-1"
                      data-testid="input-timeline"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                <h4 className="font-medium flex items-center gap-2">
                  <Building2 className="h-4 w-4" />
                  Quick Summary
                </h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">Total Apps:</span>
                    <span className="ml-2 font-medium">{inputs.totalApps}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Team:</span>
                    <span className="ml-2 font-medium">{inputs.teamSize} people</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Complexity Mix:</span>
                    <span className="ml-2 font-medium">
                      {inputs.simpleApps}S / {inputs.mediumApps}M / {inputs.complexApps}C
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Rate:</span>
                    <span className="ml-2 font-medium">${inputs.hourlyRate}/hr</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-between">
        <Button
          variant="outline"
          onClick={() => setStep(s => s - 1)}
          disabled={step === 1}
          data-testid="button-previous"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Previous
        </Button>
        {step < 3 ? (
          <Button onClick={() => setStep(s => s + 1)} data-testid="button-next">
            Next
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        ) : (
          <Button onClick={handleCalculate} data-testid="button-calculate">
            <Calculator className="mr-2 h-4 w-4" />
            Calculate Results
          </Button>
        )}
      </div>
    </div>
  );
}
