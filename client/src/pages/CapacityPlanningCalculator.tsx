import { useState } from "react";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { 
  Calculator, 
  Cpu, 
  HardDrive, 
  Users, 
  BarChart3, 
  TrendingUp,
  DollarSign,
  Server,
  Zap,
  Database,
  RefreshCw,
  Clock,
  CheckCircle,
  XCircle,
  Minus,
  Download,
  ArrowRight,
  Layers,
  Activity,
  Scale
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { ExportButtons } from "@/components/ExportButtons";
import { formatCurrency } from "@/lib/exportUtils";

interface CapacityInputs {
  numReports: number;
  numDatasets: number;
  dataVolumeGB: number;
  viewerUsers: number;
  creatorUsers: number;
  adminUsers: number;
  refreshFrequency: string;
  peakConcurrentUsers: number;
  apiUsageLevel: string;
  embeddedUsage: boolean;
  currentQlikCostMonthly: number;
}

interface LicenseTier {
  id: string;
  name: string;
  type: "user" | "capacity";
  costMonthly: number;
  costUnit: string;
  vCores: number;
  memoryGB: number;
  storageGB: number;
  maxRefreshParallelism: number;
  maxDatasetSizeGB: number;
  features: Record<string, boolean | string>;
}

const licenseTiers: LicenseTier[] = [
  {
    id: "pro",
    name: "Power BI Pro",
    type: "user",
    costMonthly: 10,
    costUnit: "per user",
    vCores: 0,
    memoryGB: 1,
    storageGB: 10,
    maxRefreshParallelism: 8,
    maxDatasetSizeGB: 1,
    features: {
      "Share content": true,
      "Paginated reports": false,
      "AI capabilities": false,
      "Dataflows Gen2": false,
      "Deployment pipelines": false,
      "XMLA endpoint": false,
      "Unlimited sharing": false,
      "Large dataset storage": false,
      "Auto page refresh": false,
      "Embedded analytics": false,
      "Parallel refreshes": "8 per day",
    },
  },
  {
    id: "ppu",
    name: "Premium Per User (PPU)",
    type: "user",
    costMonthly: 20,
    costUnit: "per user",
    vCores: 0,
    memoryGB: 25,
    storageGB: 100,
    maxRefreshParallelism: 48,
    maxDatasetSizeGB: 10,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": false,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": false,
      "Parallel refreshes": "48 per day",
    },
  },
  {
    id: "p1",
    name: "Premium P1",
    type: "capacity",
    costMonthly: 4995,
    costUnit: "per capacity",
    vCores: 8,
    memoryGB: 25,
    storageGB: 100000,
    maxRefreshParallelism: 150,
    maxDatasetSizeGB: 25,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": true,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": true,
      "Parallel refreshes": "Unlimited",
    },
  },
  {
    id: "p2",
    name: "Premium P2",
    type: "capacity",
    costMonthly: 9990,
    costUnit: "per capacity",
    vCores: 16,
    memoryGB: 50,
    storageGB: 100000,
    maxRefreshParallelism: 300,
    maxDatasetSizeGB: 50,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": true,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": true,
      "Parallel refreshes": "Unlimited",
    },
  },
  {
    id: "p3",
    name: "Premium P3",
    type: "capacity",
    costMonthly: 19980,
    costUnit: "per capacity",
    vCores: 32,
    memoryGB: 100,
    storageGB: 100000,
    maxRefreshParallelism: 600,
    maxDatasetSizeGB: 100,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": true,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": true,
      "Parallel refreshes": "Unlimited",
    },
  },
  {
    id: "f64",
    name: "Fabric F64",
    type: "capacity",
    costMonthly: 5990,
    costUnit: "per capacity",
    vCores: 64,
    memoryGB: 100,
    storageGB: 100000,
    maxRefreshParallelism: 500,
    maxDatasetSizeGB: 100,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": true,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": true,
      "Parallel refreshes": "Unlimited",
    },
  },
  {
    id: "f128",
    name: "Fabric F128",
    type: "capacity",
    costMonthly: 11980,
    costUnit: "per capacity",
    vCores: 128,
    memoryGB: 200,
    storageGB: 100000,
    maxRefreshParallelism: 1000,
    maxDatasetSizeGB: 200,
    features: {
      "Share content": true,
      "Paginated reports": true,
      "AI capabilities": true,
      "Dataflows Gen2": true,
      "Deployment pipelines": true,
      "XMLA endpoint": true,
      "Unlimited sharing": true,
      "Large dataset storage": true,
      "Auto page refresh": true,
      "Embedded analytics": true,
      "Parallel refreshes": "Unlimited",
    },
  },
];

const featureList = [
  "Share content",
  "Paginated reports",
  "AI capabilities",
  "Dataflows Gen2",
  "Deployment pipelines",
  "XMLA endpoint",
  "Unlimited sharing",
  "Large dataset storage",
  "Auto page refresh",
  "Embedded analytics",
  "Parallel refreshes",
];

function calculateCapacityNeeds(inputs: CapacityInputs) {
  const totalUsers = inputs.viewerUsers + inputs.creatorUsers + inputs.adminUsers;
  
  const vCoresNeeded = Math.ceil(
    (inputs.numDatasets * 0.2) + 
    (inputs.dataVolumeGB * 0.1) + 
    (inputs.peakConcurrentUsers * 0.05) +
    (inputs.apiUsageLevel === "high" ? 4 : inputs.apiUsageLevel === "medium" ? 2 : 0)
  );
  
  const memoryNeeded = Math.ceil(
    (inputs.dataVolumeGB * 1.5) + 
    (inputs.numDatasets * 2) +
    (inputs.peakConcurrentUsers * 0.1)
  );
  
  const storageNeeded = Math.ceil(
    inputs.dataVolumeGB * 2 + 
    (inputs.numReports * 0.1)
  );
  
  const refreshesPerDay = {
    "hourly": 24,
    "every-4-hours": 6,
    "every-6-hours": 4,
    "daily": 1,
    "weekly": 0.14,
  }[inputs.refreshFrequency] || 1;
  
  const parallelismNeeded = Math.ceil(inputs.numDatasets * refreshesPerDay / 24);
  
  return {
    vCoresNeeded,
    memoryNeeded,
    storageNeeded,
    parallelismNeeded,
    totalUsers,
    refreshesPerDay: Math.ceil(refreshesPerDay * inputs.numDatasets),
  };
}

function getRecommendedTier(inputs: CapacityInputs, needs: ReturnType<typeof calculateCapacityNeeds>): LicenseTier {
  if (inputs.embeddedUsage) {
    if (needs.vCoresNeeded > 64) return licenseTiers.find(t => t.id === "f128")!;
    if (needs.vCoresNeeded > 16) return licenseTiers.find(t => t.id === "f64")!;
    return licenseTiers.find(t => t.id === "p1")!;
  }
  
  if (needs.totalUsers > 500 || inputs.dataVolumeGB > 50 || inputs.apiUsageLevel === "high") {
    if (needs.vCoresNeeded > 64) return licenseTiers.find(t => t.id === "f128")!;
    if (needs.vCoresNeeded > 16) return licenseTiers.find(t => t.id === "f64")!;
    if (needs.vCoresNeeded > 8) return licenseTiers.find(t => t.id === "p2")!;
    return licenseTiers.find(t => t.id === "p1")!;
  }
  
  if (needs.totalUsers <= 50 && inputs.dataVolumeGB <= 10 && inputs.apiUsageLevel === "none") {
    return licenseTiers.find(t => t.id === "pro")!;
  }
  
  if (needs.totalUsers <= 200 && !inputs.embeddedUsage) {
    return licenseTiers.find(t => t.id === "ppu")!;
  }
  
  return licenseTiers.find(t => t.id === "p1")!;
}

function calculateCost(tier: LicenseTier, totalUsers: number): { monthly: number; annual: number; perUser: number } {
  let monthly: number;
  if (tier.type === "user") {
    monthly = tier.costMonthly * totalUsers;
  } else {
    monthly = tier.costMonthly;
  }
  return {
    monthly,
    annual: monthly * 12,
    perUser: totalUsers > 0 ? monthly / totalUsers : 0,
  };
}

function getUtilizationPercent(needed: number, available: number): number {
  if (available === 0) return 100;
  return Math.min(100, Math.round((needed / available) * 100));
}

export default function CapacityPlanningCalculator() {
  const { isDemoMode } = useDemoMode();
  
  const [inputs, setInputs] = useState<CapacityInputs>({
    numReports: 50,
    numDatasets: 25,
    dataVolumeGB: 100,
    viewerUsers: 200,
    creatorUsers: 30,
    adminUsers: 5,
    refreshFrequency: "every-6-hours",
    peakConcurrentUsers: 50,
    apiUsageLevel: "medium",
    embeddedUsage: false,
    currentQlikCostMonthly: 15000,
  });

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<{ inputs: CapacityInputs }>({
    toolKey: "capacity-planning-calculator",
    state: { inputs },
    restore: (saved) => {
      if (saved.inputs) setInputs((prev) => ({ ...prev, ...saved.inputs }));
    },
  });

  const needs = calculateCapacityNeeds(inputs);
  const recommendedTier = getRecommendedTier(inputs, needs);
  const cost = calculateCost(recommendedTier, needs.totalUsers);
  const annualSavings = (inputs.currentQlikCostMonthly * 12) - cost.annual;
  const roiPercent = inputs.currentQlikCostMonthly > 0 
    ? ((annualSavings / (inputs.currentQlikCostMonthly * 12)) * 100) 
    : 0;

  const updateInput = <K extends keyof CapacityInputs>(key: K, value: CapacityInputs[K]) => {
    setInputs(prev => ({ ...prev, [key]: value }));
  };

  const exportHeaders = ["Metric", "Value", "Details"];
  const exportRows = [
    ["Recommended License", recommendedTier.name, recommendedTier.costUnit],
    ["Monthly Cost", formatCurrency(cost.monthly), ""],
    ["Annual Cost", formatCurrency(cost.annual), ""],
    ["Cost Per User", formatCurrency(cost.perUser), "per month"],
    ["Total Users", needs.totalUsers.toString(), `${inputs.viewerUsers} viewers, ${inputs.creatorUsers} creators, ${inputs.adminUsers} admins`],
    ["V-Cores Needed", needs.vCoresNeeded.toString(), `${recommendedTier.vCores} available`],
    ["Memory Needed (GB)", needs.memoryNeeded.toString(), `${recommendedTier.memoryGB} available`],
    ["Storage Needed (GB)", needs.storageNeeded.toString(), `${recommendedTier.storageGB} available`],
    ["Current Qlik Cost", formatCurrency(inputs.currentQlikCostMonthly * 12), "annual"],
    ["Annual Savings", formatCurrency(annualSavings), `${roiPercent.toFixed(1)}% ROI`],
  ];

  const exportSummary = [
    { label: "Recommended License", value: recommendedTier.name },
    { label: "Monthly Cost", value: formatCurrency(cost.monthly) },
    { label: "Annual Cost", value: formatCurrency(cost.annual) },
    { label: "Annual Savings vs Qlik", value: formatCurrency(annualSavings) },
    { label: "ROI", value: `${roiPercent.toFixed(1)}%` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Calculator className="h-7 w-7 text-primary" />
            Capacity Planning Calculator
          </h1>
          <p className="text-sm md:text-base text-muted-foreground">
            Estimate Power BI Premium/PPU/Pro license capacity based on your migration metrics
          </p>
          <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
        </div>
        <ExportButtons
          title="Capacity Planning Analysis Report"
          subtitle="Power BI License Capacity Recommendation"
          headers={exportHeaders}
          rows={exportRows}
          summaryData={exportSummary}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-primary/50 bg-primary/5" data-testid="card-recommended-license">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Recommended License</CardTitle>
            <Scale className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-xl font-bold text-primary" data-testid="text-recommended-tier">
              {recommendedTier.name}
            </div>
            <p className="text-xs text-muted-foreground">
              {recommendedTier.costUnit}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-monthly-cost">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Monthly Cost</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-monthly-cost">
              {formatCurrency(cost.monthly)}
            </div>
            <p className="text-xs text-muted-foreground">
              {formatCurrency(cost.perUser)}/user
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-annual-cost">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Annual Cost</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-annual-cost">
              {formatCurrency(cost.annual)}
            </div>
            <p className="text-xs text-muted-foreground">
              {needs.totalUsers} total users
            </p>
          </CardContent>
        </Card>

        <Card className={annualSavings > 0 ? "border-green-500/50 bg-green-500/5" : ""} data-testid="card-annual-savings">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Annual Savings</CardTitle>
            <TrendingUp className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${annualSavings > 0 ? "text-green-600" : "text-muted-foreground"}`} data-testid="text-annual-savings">
              {annualSavings > 0 ? formatCurrency(annualSavings) : "$0"}
            </div>
            <p className="text-xs text-muted-foreground">
              {roiPercent > 0 ? `${roiPercent.toFixed(1)}% ROI vs Qlik` : "vs current Qlik cost"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="inputs" className="space-y-4">
        <TabsList data-testid="tabs-capacity">
          <TabsTrigger value="inputs" data-testid="tab-inputs">Migration Metrics</TabsTrigger>
          <TabsTrigger value="capacity" data-testid="tab-capacity">Capacity Analysis</TabsTrigger>
          <TabsTrigger value="comparison" data-testid="tab-comparison">License Comparison</TabsTrigger>
          <TabsTrigger value="features" data-testid="tab-features">Feature Availability</TabsTrigger>
          <TabsTrigger value="scaling" data-testid="tab-scaling">Scaling Recommendations</TabsTrigger>
        </TabsList>

        <TabsContent value="inputs" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-5 w-5" />
                  Content Metrics
                </CardTitle>
                <CardDescription>Define your report and dataset inventory</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Number of Reports/Dashboards</Label>
                    <span className="font-mono text-sm" data-testid="text-num-reports">{inputs.numReports}</span>
                  </div>
                  <Slider
                    value={[inputs.numReports]}
                    onValueChange={(v) => updateInput("numReports", v[0])}
                    min={1}
                    max={500}
                    step={1}
                    data-testid="slider-reports"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Number of Datasets</Label>
                    <span className="font-mono text-sm" data-testid="text-num-datasets">{inputs.numDatasets}</span>
                  </div>
                  <Slider
                    value={[inputs.numDatasets]}
                    onValueChange={(v) => updateInput("numDatasets", v[0])}
                    min={1}
                    max={200}
                    step={1}
                    data-testid="slider-datasets"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Total Data Volume (GB)</Label>
                    <span className="font-mono text-sm" data-testid="text-data-volume">{inputs.dataVolumeGB} GB</span>
                  </div>
                  <Slider
                    value={[inputs.dataVolumeGB]}
                    onValueChange={(v) => updateInput("dataVolumeGB", v[0])}
                    min={1}
                    max={1000}
                    step={5}
                    data-testid="slider-data-volume"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Refresh Frequency</Label>
                  <Select value={inputs.refreshFrequency} onValueChange={(v) => updateInput("refreshFrequency", v)}>
                    <SelectTrigger data-testid="select-refresh-frequency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hourly">Hourly</SelectItem>
                      <SelectItem value="every-4-hours">Every 4 Hours</SelectItem>
                      <SelectItem value="every-6-hours">Every 6 Hours</SelectItem>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5" />
                  User Metrics
                </CardTitle>
                <CardDescription>Define your user base and usage patterns</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>Viewers</Label>
                    <Input
                      type="number"
                      value={inputs.viewerUsers}
                      onChange={(e) => updateInput("viewerUsers", parseInt(e.target.value) || 0)}
                      min={0}
                      data-testid="input-viewers"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Creators</Label>
                    <Input
                      type="number"
                      value={inputs.creatorUsers}
                      onChange={(e) => updateInput("creatorUsers", parseInt(e.target.value) || 0)}
                      min={0}
                      data-testid="input-creators"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Admins</Label>
                    <Input
                      type="number"
                      value={inputs.adminUsers}
                      onChange={(e) => updateInput("adminUsers", parseInt(e.target.value) || 0)}
                      min={0}
                      data-testid="input-admins"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Peak Concurrent Users</Label>
                    <span className="font-mono text-sm" data-testid="text-peak-users">{inputs.peakConcurrentUsers}</span>
                  </div>
                  <Slider
                    value={[inputs.peakConcurrentUsers]}
                    onValueChange={(v) => updateInput("peakConcurrentUsers", v[0])}
                    min={1}
                    max={500}
                    step={5}
                    data-testid="slider-peak-users"
                  />
                </div>

                <div className="space-y-2">
                  <Label>API/Programmatic Usage</Label>
                  <Select value={inputs.apiUsageLevel} onValueChange={(v) => updateInput("apiUsageLevel", v)}>
                    <SelectTrigger data-testid="select-api-usage">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      <SelectItem value="low">Low (occasional API calls)</SelectItem>
                      <SelectItem value="medium">Medium (regular API usage)</SelectItem>
                      <SelectItem value="high">High (heavy API/automation)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Embedded Analytics</Label>
                    <p className="text-xs text-muted-foreground">Embed reports in external applications</p>
                  </div>
                  <Switch
                    checked={inputs.embeddedUsage}
                    onCheckedChange={(checked) => updateInput("embeddedUsage", checked)}
                    data-testid="switch-embedded"
                  />
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-5 w-5" />
                  Current Qlik Licensing Cost
                </CardTitle>
                <CardDescription>Enter your current monthly Qlik licensing spend for ROI calculation</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-4">
                  <div className="flex-1 space-y-2">
                    <Label>Current Monthly Qlik License Cost ($)</Label>
                    <Input
                      type="number"
                      value={inputs.currentQlikCostMonthly}
                      onChange={(e) => updateInput("currentQlikCostMonthly", parseFloat(e.target.value) || 0)}
                      min={0}
                      step={100}
                      data-testid="input-qlik-cost"
                    />
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-muted-foreground">Annual Qlik Cost</p>
                    <p className="text-xl font-bold">{formatCurrency(inputs.currentQlikCostMonthly * 12)}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="capacity" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-5 w-5" />
                  Capacity Requirements
                </CardTitle>
                <CardDescription>Calculated resource needs based on your inputs</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <Cpu className="h-4 w-4" />
                        V-Cores Needed
                      </span>
                      <span className="font-medium" data-testid="text-vcores-needed">
                        {needs.vCoresNeeded} / {recommendedTier.vCores || "Shared"}
                      </span>
                    </div>
                    <Progress 
                      value={getUtilizationPercent(needs.vCoresNeeded, recommendedTier.vCores)} 
                      className="h-3" 
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <Server className="h-4 w-4" />
                        Memory (GB)
                      </span>
                      <span className="font-medium" data-testid="text-memory-needed">
                        {needs.memoryNeeded} / {recommendedTier.memoryGB} GB
                      </span>
                    </div>
                    <Progress 
                      value={getUtilizationPercent(needs.memoryNeeded, recommendedTier.memoryGB)} 
                      className="h-3" 
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <HardDrive className="h-4 w-4" />
                        Storage (GB)
                      </span>
                      <span className="font-medium" data-testid="text-storage-needed">
                        {needs.storageNeeded} / {recommendedTier.storageGB.toLocaleString()} GB
                      </span>
                    </div>
                    <Progress 
                      value={getUtilizationPercent(needs.storageNeeded, recommendedTier.storageGB)} 
                      className="h-3" 
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <RefreshCw className="h-4 w-4" />
                        Refresh Parallelism
                      </span>
                      <span className="font-medium" data-testid="text-parallelism-needed">
                        {needs.parallelismNeeded} / {recommendedTier.maxRefreshParallelism}
                      </span>
                    </div>
                    <Progress 
                      value={getUtilizationPercent(needs.parallelismNeeded, recommendedTier.maxRefreshParallelism)} 
                      className="h-3" 
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5" />
                  Capacity Utilization Projection
                </CardTitle>
                <CardDescription>Estimated utilization of the recommended tier</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 border rounded-lg text-center" data-testid="card-total-users">
                    <p className="text-sm text-muted-foreground">Total Users</p>
                    <p className="text-3xl font-bold" data-testid="text-total-users">{needs.totalUsers}</p>
                    <div className="flex justify-center gap-2 mt-2">
                      <Badge variant="outline">{inputs.viewerUsers} viewers</Badge>
                    </div>
                  </div>
                  <div className="p-4 border rounded-lg text-center" data-testid="card-daily-refreshes">
                    <p className="text-sm text-muted-foreground">Daily Refreshes</p>
                    <p className="text-3xl font-bold" data-testid="text-daily-refreshes">{needs.refreshesPerDay}</p>
                    <Badge variant="secondary" className="mt-2">
                      {inputs.refreshFrequency.replace("-", " ")}
                    </Badge>
                  </div>
                </div>

                <div className="p-4 border rounded-lg" data-testid="card-capacity-health">
                  <div className="flex items-center justify-between mb-3">
                    <p className="font-medium">Overall Capacity Health</p>
                    <Badge variant="default">Optimal</Badge>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Max Dataset Size Allowed</span>
                      <span className="font-medium">{recommendedTier.maxDatasetSizeGB} GB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Your Largest Dataset (est.)</span>
                      <span className="font-medium">{Math.ceil(inputs.dataVolumeGB / inputs.numDatasets)} GB</span>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-muted/50 rounded-lg" data-testid="card-growth-headroom">
                  <p className="text-sm text-muted-foreground mb-2">Headroom for Growth</p>
                  <div className="flex items-center gap-4">
                    <div className="flex-1">
                      <p className="text-2xl font-bold text-green-600" data-testid="text-vcore-headroom">
                        {Math.max(0, 100 - getUtilizationPercent(needs.vCoresNeeded, recommendedTier.vCores))}%
                      </p>
                      <p className="text-xs text-muted-foreground">V-Core capacity available</p>
                    </div>
                    <div className="flex-1">
                      <p className="text-2xl font-bold text-green-600" data-testid="text-memory-headroom">
                        {Math.max(0, 100 - getUtilizationPercent(needs.memoryNeeded, recommendedTier.memoryGB))}%
                      </p>
                      <p className="text-xs text-muted-foreground">Memory available</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="comparison" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>License Tier Cost Comparison</CardTitle>
              <CardDescription>Compare costs across all Power BI and Fabric license tiers</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>License Tier</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Base Cost</TableHead>
                    <TableHead className="text-right">Monthly Cost</TableHead>
                    <TableHead className="text-right">Annual Cost</TableHead>
                    <TableHead className="text-right">Per User</TableHead>
                    <TableHead>Recommendation</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {licenseTiers.map((tier) => {
                    const tierCost = calculateCost(tier, needs.totalUsers);
                    const isRecommended = tier.id === recommendedTier.id;
                    
                    return (
                      <TableRow key={tier.id} className={isRecommended ? "bg-primary/5" : ""} data-testid={`row-tier-${tier.id}`}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{tier.name}</span>
                            {isRecommended && <Badge variant="default">Recommended</Badge>}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={tier.type === "capacity" ? "secondary" : "outline"}>
                            {tier.type === "capacity" ? "Capacity" : "Per User"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {formatCurrency(tier.costMonthly)}
                          <span className="text-xs text-muted-foreground ml-1">{tier.costUnit}</span>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatCurrency(tierCost.monthly)}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatCurrency(tierCost.annual)}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatCurrency(tierCost.perUser)}/mo
                        </TableCell>
                        <TableCell>
                          {isRecommended ? (
                            <Badge className="bg-green-500/10 text-green-700">Best Fit</Badge>
                          ) : tier.vCores < needs.vCoresNeeded && tier.type === "capacity" ? (
                            <Badge variant="destructive">Insufficient</Badge>
                          ) : tierCost.monthly > cost.monthly * 1.5 ? (
                            <Badge variant="outline">Oversized</Badge>
                          ) : (
                            <Badge variant="secondary">Alternative</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5" />
                ROI Analysis vs Current Qlik Licensing
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-6 md:grid-cols-3">
                <div className="p-4 border rounded-lg text-center" data-testid="card-qlik-annual-cost">
                  <p className="text-sm text-muted-foreground mb-2">Current Qlik Annual Cost</p>
                  <p className="text-3xl font-bold text-amber-600" data-testid="text-qlik-annual-cost">
                    {formatCurrency(inputs.currentQlikCostMonthly * 12)}
                  </p>
                </div>
                <div className="flex items-center justify-center">
                  <ArrowRight className="h-8 w-8 text-muted-foreground" />
                </div>
                <div className="p-4 border rounded-lg text-center" data-testid="card-powerbi-annual-cost">
                  <p className="text-sm text-muted-foreground mb-2">Power BI Annual Cost</p>
                  <p className="text-3xl font-bold text-primary" data-testid="text-powerbi-annual-cost">
                    {formatCurrency(cost.annual)}
                  </p>
                </div>
              </div>
              
              {annualSavings > 0 && (
                <div className="mt-6 p-4 bg-green-500/5 border border-green-500/30 rounded-lg" data-testid="card-roi-savings">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-lg font-medium text-green-700">Annual Savings</p>
                      <p className="text-sm text-muted-foreground">By migrating to {recommendedTier.name}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-3xl font-bold text-green-600" data-testid="text-roi-savings-amount">{formatCurrency(annualSavings)}</p>
                      <Badge className="bg-green-500/10 text-green-700" data-testid="badge-roi-reduction">{roiPercent.toFixed(1)}% reduction</Badge>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Feature Availability by License Tier</CardTitle>
              <CardDescription>Compare available features across license types</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sticky left-0 bg-background">Feature</TableHead>
                      {licenseTiers.slice(0, 5).map((tier) => (
                        <TableHead key={tier.id} className="text-center min-w-[120px]">
                          <div>
                            {tier.name}
                            {tier.id === recommendedTier.id && (
                              <Badge variant="default" className="ml-2 text-xs">Recommended</Badge>
                            )}
                          </div>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {featureList.map((feature) => (
                      <TableRow key={feature} data-testid={`row-feature-${feature.replace(/\s+/g, '-').toLowerCase()}`}>
                        <TableCell className="sticky left-0 bg-background font-medium">
                          {feature}
                        </TableCell>
                        {licenseTiers.slice(0, 5).map((tier) => {
                          const value = tier.features[feature];
                          return (
                            <TableCell key={tier.id} className="text-center" data-testid={`cell-feature-${feature.replace(/\s+/g, '-').toLowerCase()}-${tier.id}`}>
                              {typeof value === "boolean" ? (
                                value ? (
                                  <CheckCircle className="h-5 w-5 text-green-600 mx-auto" data-testid={`icon-check-${tier.id}-${feature.replace(/\s+/g, '-').toLowerCase()}`} />
                                ) : (
                                  <XCircle className="h-5 w-5 text-muted-foreground mx-auto" data-testid={`icon-x-${tier.id}-${feature.replace(/\s+/g, '-').toLowerCase()}`} />
                                )
                              ) : (
                                <span className="text-sm" data-testid={`text-feature-value-${feature.replace(/\s+/g, '-').toLowerCase()}-${tier.id}`}>{value}</span>
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="scaling" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="h-5 w-5" />
                  Growth Recommendations
                </CardTitle>
                <CardDescription>Plan for future capacity needs</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-4">
                  {[
                    {
                      title: "User Growth",
                      description: "If users grow by 50%",
                      current: needs.totalUsers,
                      projected: Math.ceil(needs.totalUsers * 1.5),
                      recommendation: needs.totalUsers * 1.5 > 300 && recommendedTier.type === "user" 
                        ? "Consider capacity-based licensing" 
                        : "Current tier can accommodate",
                    },
                    {
                      title: "Data Growth",
                      description: "If data volume doubles",
                      current: `${inputs.dataVolumeGB} GB`,
                      projected: `${inputs.dataVolumeGB * 2} GB`,
                      recommendation: inputs.dataVolumeGB * 2 > recommendedTier.maxDatasetSizeGB * inputs.numDatasets
                        ? "Upgrade to higher capacity tier"
                        : "Current tier can accommodate",
                    },
                    {
                      title: "Report Growth",
                      description: "If reports increase by 100",
                      current: inputs.numReports,
                      projected: inputs.numReports + 100,
                      recommendation: "Monitor refresh capacity",
                    },
                  ].map((item, index) => (
                    <div key={index} className="p-4 border rounded-lg" data-testid={`card-scenario-${item.title.replace(/\s+/g, '-').toLowerCase()}`}>
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <p className="font-medium" data-testid={`text-scenario-title-${index}`}>{item.title}</p>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                        </div>
                        <Badge variant="secondary" data-testid={`badge-scenario-projection-${index}`}>
                          {item.current} → {item.projected}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground" data-testid={`text-scenario-recommendation-${index}`}>
                        <span className="font-medium">Recommendation: </span>
                        {item.recommendation}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Zap className="h-5 w-5" />
                  Upgrade Path
                </CardTitle>
                <CardDescription>Recommended scaling options as you grow</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {licenseTiers
                  .filter(tier => 
                    tier.vCores >= recommendedTier.vCores || tier.type === "user"
                  )
                  .slice(0, 4)
                  .map((tier, index) => {
                    const tierCost = calculateCost(tier, needs.totalUsers);
                    const isCurrentRec = tier.id === recommendedTier.id;
                    
                    return (
                      <div 
                        key={tier.id} 
                        className={`p-4 border rounded-lg ${isCurrentRec ? "border-primary bg-primary/5" : ""}`}
                        data-testid={`card-upgrade-path-${tier.id}`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                              isCurrentRec ? "bg-primary text-primary-foreground" : "bg-muted"
                            }`} data-testid={`badge-upgrade-index-${tier.id}`}>
                              {index + 1}
                            </span>
                            <span className="font-medium" data-testid={`text-upgrade-tier-name-${tier.id}`}>{tier.name}</span>
                            {isCurrentRec && <Badge variant="default" data-testid={`badge-current-recommendation-${tier.id}`}>Current Recommendation</Badge>}
                          </div>
                          <span className="font-bold" data-testid={`text-upgrade-cost-${tier.id}`}>{formatCurrency(tierCost.monthly)}/mo</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-sm text-muted-foreground">
                          <div data-testid={`text-upgrade-vcores-${tier.id}`}>{tier.vCores || "Shared"} v-cores</div>
                          <div data-testid={`text-upgrade-memory-${tier.id}`}>{tier.memoryGB} GB RAM</div>
                          <div data-testid={`text-upgrade-max-dataset-${tier.id}`}>{tier.maxDatasetSizeGB} GB max dataset</div>
                        </div>
                      </div>
                    );
                  })}

                <div className="p-4 bg-muted/50 rounded-lg">
                  <p className="text-sm font-medium mb-2">Pro Tip</p>
                  <p className="text-sm text-muted-foreground">
                    Microsoft Fabric offers pay-as-you-go capacity that can scale automatically. 
                    Consider F64 or F128 for organizations expecting significant growth or 
                    variable workloads.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
