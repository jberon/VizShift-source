import { useState } from "react";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  Calculator, 
  Download,
  TrendingDown,
  TrendingUp,
  DollarSign,
  Server,
  Users,
  Clock,
  Database,
  Cloud,
  BarChart3,
  PieChart,
  ArrowRight,
  CheckCircle
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface CostCategory {
  name: string;
  qlik: number;
  powerBi: number;
  fabric: number;
}

export default function TCOCalculator() {
  const { isDemoMode } = useDemoMode();
  
  const [qlikUsers, setQlikUsers] = useState(500);
  const [qlikLicenseType, setQlikLicenseType] = useState("enterprise");
  const [dashboardCount, setDashboardCount] = useState(150);
  const [dataVolumeTB, setDataVolumeTB] = useState(5);
  const [yearsToProject, setYearsToProject] = useState(3);
  const [powerBiLicenseType, setPowerBiLicenseType] = useState("premium_per_user");

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<{
    qlikUsers: number;
    qlikLicenseType: string;
    dashboardCount: number;
    dataVolumeTB: number;
    yearsToProject: number;
    powerBiLicenseType: string;
  }>({
    toolKey: "tco-calculator",
    state: { qlikUsers, qlikLicenseType, dashboardCount, dataVolumeTB, yearsToProject, powerBiLicenseType },
    restore: (saved) => {
      if (typeof saved.qlikUsers === "number") setQlikUsers(saved.qlikUsers);
      if (typeof saved.qlikLicenseType === "string") setQlikLicenseType(saved.qlikLicenseType);
      if (typeof saved.dashboardCount === "number") setDashboardCount(saved.dashboardCount);
      if (typeof saved.dataVolumeTB === "number") setDataVolumeTB(saved.dataVolumeTB);
      if (typeof saved.yearsToProject === "number") setYearsToProject(saved.yearsToProject);
      if (typeof saved.powerBiLicenseType === "string") setPowerBiLicenseType(saved.powerBiLicenseType);
    },
  });

  const qlikCosts = {
    enterprise: 1500,
    analyzer: 500,
    analyzer_capacity: 350
  };

  const powerBiCosts = {
    pro: 10,
    premium_per_user: 20,
    premium_capacity: 4995
  };

  const fabricCosts = {
    f2: 262.80,
    f4: 525.60,
    f8: 1051.20,
    f16: 2102.40
  };

  const calculateQlikTCO = () => {
    const licenseCost = qlikUsers * qlikCosts[qlikLicenseType as keyof typeof qlikCosts] * 12;
    const infrastructure = dashboardCount * 200 * 12;
    const maintenance = licenseCost * 0.20;
    const support = qlikUsers * 50 * 12;
    const training = qlikUsers * 100;
    return {
      license: licenseCost,
      infrastructure,
      maintenance,
      support,
      training,
      total: licenseCost + infrastructure + maintenance + support + training
    };
  };

  const calculatePowerBiTCO = () => {
    let licenseCost;
    if (powerBiLicenseType === "premium_capacity") {
      licenseCost = powerBiCosts.premium_capacity * 12;
    } else {
      licenseCost = qlikUsers * powerBiCosts[powerBiLicenseType as keyof typeof powerBiCosts] * 12;
    }
    const infrastructure = 0;
    const maintenance = licenseCost * 0.05;
    const support = qlikUsers * 20 * 12;
    const training = qlikUsers * 150;
    const migration = dashboardCount * 500;
    return {
      license: licenseCost,
      infrastructure,
      maintenance,
      support,
      training,
      migration,
      total: licenseCost + infrastructure + maintenance + support + training + migration
    };
  };

  const calculateFabricTCO = () => {
    const capacityNeeded = dataVolumeTB <= 5 ? "f4" : dataVolumeTB <= 20 ? "f8" : "f16";
    const licenseCost = fabricCosts[capacityNeeded as keyof typeof fabricCosts] * 12;
    const infrastructure = 0;
    const maintenance = licenseCost * 0.05;
    const support = qlikUsers * 15 * 12;
    const training = qlikUsers * 200;
    const migration = dashboardCount * 600;
    return {
      license: licenseCost,
      infrastructure,
      maintenance,
      support,
      training,
      migration,
      total: licenseCost + infrastructure + maintenance + support + training + migration
    };
  };

  const qlikTCO = calculateQlikTCO();
  const powerBiTCO = calculatePowerBiTCO();
  const fabricTCO = calculateFabricTCO();

  const year1Savings = qlikTCO.total - powerBiTCO.total;
  const yearNSavings = (qlikTCO.total - powerBiTCO.total + powerBiTCO.migration) * (yearsToProject - 1);
  const totalSavings = year1Savings + yearNSavings;
  const savingsPercent = Math.round((totalSavings / (qlikTCO.total * yearsToProject)) * 100);

  const formatCurrency = (num: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(num);
  };

  const costCategories: CostCategory[] = [
    { name: "Licensing", qlik: qlikTCO.license, powerBi: powerBiTCO.license, fabric: fabricTCO.license },
    { name: "Infrastructure", qlik: qlikTCO.infrastructure, powerBi: powerBiTCO.infrastructure, fabric: fabricTCO.infrastructure },
    { name: "Maintenance", qlik: qlikTCO.maintenance, powerBi: powerBiTCO.maintenance, fabric: fabricTCO.maintenance },
    { name: "Support", qlik: qlikTCO.support, powerBi: powerBiTCO.support, fabric: fabricTCO.support },
    { name: "Training", qlik: qlikTCO.training, powerBi: powerBiTCO.training, fabric: fabricTCO.training }
  ];

  const handleExport = () => {
    const report = `
TCO Analysis Report
Generated: ${new Date().toLocaleDateString()}

Configuration:
- Users: ${qlikUsers}
- Dashboards: ${dashboardCount}
- Data Volume: ${dataVolumeTB} TB
- Projection: ${yearsToProject} years

Annual TCO Comparison:
- Qlik: ${formatCurrency(qlikTCO.total)}
- Power BI: ${formatCurrency(powerBiTCO.total)}
- Microsoft Fabric: ${formatCurrency(fabricTCO.total)}

${yearsToProject}-Year Savings with Power BI: ${formatCurrency(totalSavings)} (${savingsPercent}%)
    `.trim();
    
    const blob = new Blob([report], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tco-analysis-${new Date().toISOString().split("T")[0]}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Calculator className="h-8 w-8 text-primary" />
            TCO Calculator
          </h1>
          <p className="text-muted-foreground mt-1">
            Compare Total Cost of Ownership between Qlik and Power BI/Microsoft Fabric
          </p>
        </div>
        <div className="flex items-center gap-3">
          <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
          <Button variant="outline" onClick={handleExport} data-testid="button-export-tco">
            <Download className="h-4 w-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-lg">Configuration</CardTitle>
            <CardDescription>Adjust parameters to calculate TCO</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Number of Users</Label>
                <span className="font-mono text-sm">{qlikUsers}</span>
              </div>
              <Slider
                value={[qlikUsers]}
                onValueChange={(v) => setQlikUsers(v[0])}
                min={50}
                max={5000}
                step={50}
                data-testid="slider-users"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Dashboard Count</Label>
                <span className="font-mono text-sm">{dashboardCount}</span>
              </div>
              <Slider
                value={[dashboardCount]}
                onValueChange={(v) => setDashboardCount(v[0])}
                min={10}
                max={1000}
                step={10}
                data-testid="slider-dashboards"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Data Volume (TB)</Label>
                <span className="font-mono text-sm">{dataVolumeTB} TB</span>
              </div>
              <Slider
                value={[dataVolumeTB]}
                onValueChange={(v) => setDataVolumeTB(v[0])}
                min={1}
                max={100}
                step={1}
                data-testid="slider-data"
              />
            </div>

            <div className="space-y-2">
              <Label>Current Qlik License</Label>
              <Select value={qlikLicenseType} onValueChange={setQlikLicenseType}>
                <SelectTrigger data-testid="select-qlik-license">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="enterprise">Enterprise ($1,500/user/year)</SelectItem>
                  <SelectItem value="analyzer">Analyzer ($500/user/year)</SelectItem>
                  <SelectItem value="analyzer_capacity">Analyzer Capacity ($350/user/year)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Target Power BI License</Label>
              <Select value={powerBiLicenseType} onValueChange={setPowerBiLicenseType}>
                <SelectTrigger data-testid="select-pbi-license">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pro">Pro ($10/user/month)</SelectItem>
                  <SelectItem value="premium_per_user">Premium Per User ($20/user/month)</SelectItem>
                  <SelectItem value="premium_capacity">Premium Capacity ($4,995/month)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Projection Period</Label>
                <span className="font-mono text-sm">{yearsToProject} years</span>
              </div>
              <Slider
                value={[yearsToProject]}
                onValueChange={(v) => setYearsToProject(v[0])}
                min={1}
                max={5}
                step={1}
                data-testid="slider-years"
              />
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Annual TCO Comparison</CardTitle>
            <CardDescription>Side-by-side cost breakdown</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-3 mb-6">
              <Card className="border-2 border-amber-500/50">
                <CardContent className="p-4 text-center">
                  <div className="flex items-center justify-center gap-2 mb-2">
                    <Database className="h-5 w-5 text-amber-600" />
                    <span className="font-medium">Qlik (Current)</span>
                  </div>
                  <p className="text-3xl font-bold text-amber-600">{formatCurrency(qlikTCO.total)}</p>
                  <p className="text-sm text-muted-foreground">per year</p>
                </CardContent>
              </Card>
              <Card className="border-2 border-emerald-500/50">
                <CardContent className="p-4 text-center">
                  <div className="flex items-center justify-center gap-2 mb-2">
                    <BarChart3 className="h-5 w-5 text-emerald-600" />
                    <span className="font-medium">Power BI</span>
                    <Badge className="bg-emerald-500/10 text-emerald-700">Recommended</Badge>
                  </div>
                  <p className="text-3xl font-bold text-emerald-600">{formatCurrency(powerBiTCO.total)}</p>
                  <p className="text-sm text-muted-foreground">per year (incl. migration)</p>
                </CardContent>
              </Card>
              <Card className="border-2 border-blue-500/50">
                <CardContent className="p-4 text-center">
                  <div className="flex items-center justify-center gap-2 mb-2">
                    <Cloud className="h-5 w-5 text-blue-600" />
                    <span className="font-medium">Microsoft Fabric</span>
                  </div>
                  <p className="text-3xl font-bold text-blue-600">{formatCurrency(fabricTCO.total)}</p>
                  <p className="text-sm text-muted-foreground">per year (incl. migration)</p>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-3">
              {costCategories.map((category) => (
                <div key={category.name} className="p-3 border rounded-lg">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-medium">{category.name}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-4 text-sm">
                    <div className="text-center">
                      <p className="text-amber-600 font-mono">{formatCurrency(category.qlik)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-emerald-600 font-mono">{formatCurrency(category.powerBi)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-blue-600 font-mono">{formatCurrency(category.fabric)}</p>
                    </div>
                  </div>
                </div>
              ))}
              
              {powerBiTCO.migration > 0 && (
                <div className="p-3 border rounded-lg border-dashed">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-medium">One-Time Migration Cost</span>
                    <Badge variant="outline">Year 1 Only</Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-4 text-sm">
                    <div className="text-center text-muted-foreground">-</div>
                    <div className="text-center">
                      <p className="text-emerald-600 font-mono">{formatCurrency(powerBiTCO.migration)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-blue-600 font-mono">{formatCurrency(fabricTCO.migration)}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="bg-emerald-500/5 border-emerald-500/30">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <TrendingDown className="h-5 w-5 text-emerald-600" />
              {yearsToProject}-Year Savings with Power BI
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-4xl font-bold text-emerald-600">{formatCurrency(totalSavings)}</p>
                <p className="text-muted-foreground mt-1">{savingsPercent}% reduction in total cost</p>
              </div>
              <div className="text-right">
                <p className="text-sm text-muted-foreground">Year 1 Savings</p>
                <p className="text-xl font-bold">{formatCurrency(year1Savings)}</p>
                <p className="text-sm text-muted-foreground mt-2">Years 2-{yearsToProject} Savings</p>
                <p className="text-xl font-bold">{formatCurrency(yearNSavings)}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <CheckCircle className="h-5 w-5 text-primary" />
              Migration Benefits
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                <span className="text-sm">Eliminate on-premises infrastructure costs</span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                <span className="text-sm">Reduce maintenance overhead by 75%</span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                <span className="text-sm">Native Microsoft 365 integration</span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                <span className="text-sm">AI-powered insights with Copilot</span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle className="h-4 w-4 text-emerald-600" />
                <span className="text-sm">Automatic updates and security patches</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
