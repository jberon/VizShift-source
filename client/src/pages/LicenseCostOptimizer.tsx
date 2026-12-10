import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
  DollarSign, 
  Users, 
  TrendingDown, 
  Calculator,
  AlertTriangle,
  CheckCircle,
  XCircle,
  ArrowRight,
  Zap,
  PieChart,
  BarChart3,
  Target,
  Lightbulb,
  Download
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { OptimizationRecommendation } from "@shared/schema";
import { DemoModeEmptyState } from "@/components/DemoModeEmptyState";
import { ExportButtons } from "@/components/ExportButtons";
import { formatCurrency } from "@/lib/exportUtils";

interface LicenseType {
  id: string;
  name: string;
  platform: "qlik" | "powerbi";
  costPerUser: number;
  currentUsers: number;
  recommendedUsers: number;
  utilizationPercent: number;
  description: string;
}

interface UnusedLicense {
  id: string;
  userName: string;
  email: string;
  licenseType: string;
  lastActive: string;
  daysSinceActive: number;
  monthlyCost: number;
}

interface Recommendation {
  id: string;
  type: "consolidation" | "downgrade" | "upgrade" | "remove";
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  potentialSavings: number;
  affectedUsers: number;
}

const demoLicenseData: LicenseType[] = [
  {
    id: "qlik-analyzer",
    name: "Qlik Sense Analyzer",
    platform: "qlik",
    costPerUser: 40,
    currentUsers: 250,
    recommendedUsers: 0,
    utilizationPercent: 68,
    description: "View and interact with apps",
  },
  {
    id: "qlik-professional",
    name: "Qlik Sense Professional",
    platform: "qlik",
    costPerUser: 70,
    currentUsers: 85,
    recommendedUsers: 0,
    utilizationPercent: 72,
    description: "Create and publish apps",
  },
  {
    id: "pbi-pro",
    name: "Power BI Pro",
    platform: "powerbi",
    costPerUser: 10,
    currentUsers: 0,
    recommendedUsers: 280,
    utilizationPercent: 0,
    description: "Share and collaborate on reports",
  },
  {
    id: "pbi-premium-user",
    name: "Power BI Premium Per User",
    platform: "powerbi",
    costPerUser: 20,
    currentUsers: 0,
    recommendedUsers: 55,
    utilizationPercent: 0,
    description: "Advanced AI and large datasets",
  },
  {
    id: "fabric-f64",
    name: "Microsoft Fabric F64",
    platform: "powerbi",
    costPerUser: 5990,
    currentUsers: 0,
    recommendedUsers: 1,
    utilizationPercent: 0,
    description: "Enterprise capacity for 500+ users",
  },
];

const demoUnusedLicenses: UnusedLicense[] = [
  { id: "u1", userName: "John Smith", email: "john.smith@company.com", licenseType: "Qlik Professional", lastActive: "2025-08-15", daysSinceActive: 166, monthlyCost: 70 },
  { id: "u2", userName: "Sarah Johnson", email: "sarah.j@company.com", licenseType: "Qlik Analyzer", lastActive: "2025-09-22", daysSinceActive: 128, monthlyCost: 40 },
  { id: "u3", userName: "Mike Davis", email: "m.davis@company.com", licenseType: "Qlik Professional", lastActive: "2025-10-01", daysSinceActive: 119, monthlyCost: 70 },
  { id: "u4", userName: "Emily Chen", email: "e.chen@company.com", licenseType: "Qlik Analyzer", lastActive: "2025-11-05", daysSinceActive: 84, monthlyCost: 40 },
  { id: "u5", userName: "Robert Wilson", email: "r.wilson@company.com", licenseType: "Qlik Analyzer", lastActive: "2025-10-18", daysSinceActive: 102, monthlyCost: 40 },
  { id: "u6", userName: "Lisa Brown", email: "l.brown@company.com", licenseType: "Qlik Professional", lastActive: "2025-09-30", daysSinceActive: 120, monthlyCost: 70 },
  { id: "u7", userName: "David Lee", email: "d.lee@company.com", licenseType: "Qlik Analyzer", lastActive: "2025-11-20", daysSinceActive: 69, monthlyCost: 40 },
  { id: "u8", userName: "Jennifer Taylor", email: "j.taylor@company.com", licenseType: "Qlik Analyzer", lastActive: "2025-10-10", daysSinceActive: 110, monthlyCost: 40 },
];

const demoRecommendations: Recommendation[] = [
  {
    id: "r1",
    type: "consolidation",
    priority: "high",
    title: "Migrate Qlik Analyzer users to Power BI Pro",
    description: "250 Qlik Analyzer users can be migrated to Power BI Pro licenses, reducing per-user costs by 75%.",
    potentialSavings: 90000,
    affectedUsers: 250,
  },
  {
    id: "r2",
    type: "downgrade",
    priority: "high",
    title: "Downgrade underutilized Professional licenses",
    description: "35 Qlik Professional users with viewer-only activity can use Power BI Pro instead of Premium.",
    potentialSavings: 25200,
    affectedUsers: 35,
  },
  {
    id: "r3",
    type: "remove",
    priority: "medium",
    title: "Remove unused licenses",
    description: "8 licenses have been inactive for 60+ days. Consider reallocation or removal.",
    potentialSavings: 4920,
    affectedUsers: 8,
  },
  {
    id: "r4",
    type: "consolidation",
    priority: "medium",
    title: "Consolidate to Fabric capacity",
    description: "With 335 total users, a Fabric F64 capacity provides better value than individual Premium licenses.",
    potentialSavings: 12000,
    affectedUsers: 335,
  },
  {
    id: "r5",
    type: "upgrade",
    priority: "low",
    title: "Upgrade power users to Premium Per User",
    description: "55 advanced users creating complex reports benefit from Premium Per User features.",
    potentialSavings: 0,
    affectedUsers: 55,
  },
];

function getUtilizationColor(percent: number): string {
  if (percent >= 80) return "text-green-600";
  if (percent >= 50) return "text-amber-600";
  return "text-red-500";
}

function getUtilizationBadge(percent: number) {
  if (percent >= 80) return { variant: "default" as const, label: "Optimal" };
  if (percent >= 50) return { variant: "secondary" as const, label: "Moderate" };
  return { variant: "destructive" as const, label: "Low" };
}

function getPriorityBadge(priority: string) {
  switch (priority) {
    case "high":
      return { variant: "destructive" as const, className: "" };
    case "medium":
      return { variant: "secondary" as const, className: "" };
    default:
      return { variant: "outline" as const, className: "" };
  }
}

function getTypeIcon(type: string) {
  switch (type) {
    case "consolidation":
      return Target;
    case "downgrade":
      return TrendingDown;
    case "upgrade":
      return Zap;
    case "remove":
      return XCircle;
    default:
      return Lightbulb;
  }
}

export default function LicenseCostOptimizer() {
  const { isDemoMode } = useDemoMode();
  const [roiInputs, setRoiInputs] = useState({
    implementationCost: 25000,
    migrationMonths: 6,
    annualMaintenanceReduction: 15000,
  });

  const { data: apiRecommendations, isLoading: isLoadingRecs } = useQuery<OptimizationRecommendation[]>({
    queryKey: ["/api/optimization-recommendations"],
  });

  const mapPriority = (p: string): "high" | "medium" | "low" =>
    p === "critical" || p === "high" ? "high" : p === "low" ? "low" : "medium";
  const mapType = (t: string): Recommendation["type"] => {
    if (t === "consolidation" || t === "downgrade" || t === "upgrade" || t === "remove") return t;
    return "consolidation";
  };
  const mappedApiRecommendations: Recommendation[] = (apiRecommendations) ? apiRecommendations.map((r: OptimizationRecommendation) => ({
    id: r.id,
    type: mapType(r.recommendationType),
    priority: mapPriority(r.priority),
    title: r.title,
    description: r.description,
    potentialSavings: (r.estimatedImprovementPercent ?? 0) * 1000,
    affectedUsers: 0,
  })) : [];

  const licenseData = demoLicenseData;
  const unusedLicenses = demoUnusedLicenses;
  const recommendations = mappedApiRecommendations.length > 0 ? mappedApiRecommendations : demoRecommendations;

  const qlikLicenses = licenseData.filter((l) => l.platform === "qlik");
  const powerbiLicenses = licenseData.filter((l) => l.platform === "powerbi");

  const currentQlikCost = qlikLicenses.reduce((sum, l) => sum + l.costPerUser * l.currentUsers * 12, 0);
  const recommendedPowerBICost = powerbiLicenses.reduce((sum, l) => sum + l.costPerUser * l.recommendedUsers * 12, 0);
  const annualSavings = currentQlikCost - recommendedPowerBICost;
  const savingsPercent = currentQlikCost > 0 ? (annualSavings / currentQlikCost) * 100 : 0;

  const totalCurrentUsers = qlikLicenses.reduce((sum, l) => sum + l.currentUsers, 0);
  const totalRecommendedUsers = powerbiLicenses.reduce((sum, l) => sum + l.recommendedUsers, 0);

  const avgUtilization = qlikLicenses.length > 0
    ? qlikLicenses.reduce((sum, l) => sum + l.utilizationPercent, 0) / qlikLicenses.length
    : 0;

  const totalUnusedCost = unusedLicenses.reduce((sum, l) => sum + l.monthlyCost * 12, 0);

  const costPerUserQlik = totalCurrentUsers > 0 ? currentQlikCost / totalCurrentUsers : 0;
  const costPerUserPBI = totalRecommendedUsers > 0 ? recommendedPowerBICost / totalRecommendedUsers : 0;

  const totalRecommendationSavings = recommendations.reduce((sum, r) => sum + r.potentialSavings, 0);

  const roiPaybackMonths = annualSavings > 0
    ? Math.ceil(roiInputs.implementationCost / (annualSavings / 12))
    : 0;
  const threeYearROI = annualSavings > 0
    ? ((annualSavings * 3 + roiInputs.annualMaintenanceReduction * 3 - roiInputs.implementationCost) / roiInputs.implementationCost) * 100
    : 0;

  const exportHeaders = ["Category", "Current/Qlik", "Recommended/Power BI", "Annual Savings"];
  const exportRows = [
    ["Total Users", totalCurrentUsers, totalRecommendedUsers, "-"],
    ["Annual License Cost", formatCurrency(currentQlikCost), formatCurrency(recommendedPowerBICost), formatCurrency(annualSavings)],
    ["Cost Per User", formatCurrency(costPerUserQlik), formatCurrency(costPerUserPBI), formatCurrency(costPerUserQlik - costPerUserPBI)],
    ["Unused License Cost", formatCurrency(totalUnusedCost), "$0", formatCurrency(totalUnusedCost)],
    ...licenseData.map((l) => [
      l.name,
      l.platform === "qlik" ? l.currentUsers : "-",
      l.platform === "powerbi" ? l.recommendedUsers : "-",
      l.platform === "qlik" ? formatCurrency(l.costPerUser * l.currentUsers * 12) : "-",
    ]),
  ];

  const exportSummary = [
    { label: "Current Annual Cost (Qlik)", value: formatCurrency(currentQlikCost) },
    { label: "Recommended Annual Cost (Power BI)", value: formatCurrency(recommendedPowerBICost) },
    { label: "Projected Annual Savings", value: formatCurrency(annualSavings) },
    { label: "Savings Percentage", value: `${savingsPercent.toFixed(1)}%` },
    { label: "3-Year ROI", value: `${threeYearROI.toFixed(0)}%` },
  ];

  if (!isDemoMode) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2" data-testid="text-page-title">
              <DollarSign className="h-7 w-7 text-primary" />
              License Cost Optimizer
            </h1>
            <p className="text-sm md:text-base text-muted-foreground">
              Analyze licensing requirements and optimize costs
            </p>
          </div>
        </div>

        <DemoModeEmptyState 
          title="No License Data Available"
          featureName="license optimization"
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <DollarSign className="h-7 w-7 text-primary" />
            License Cost Optimizer
          </h1>
          <p className="text-sm md:text-base text-muted-foreground">
            Analyze licensing requirements and optimize costs
          </p>
        </div>
        <ExportButtons
          title="License Cost Analysis Report"
          subtitle="Qlik to Power BI License Optimization"
          headers={exportHeaders}
          rows={exportRows}
          summaryData={exportSummary}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-green-500/50 bg-green-500/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Annual Savings</CardTitle>
            <TrendingDown className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-annual-savings">
              {formatCurrency(annualSavings)}
            </div>
            <p className="text-xs text-muted-foreground">
              {savingsPercent.toFixed(0)}% reduction in license costs
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Current Qlik Cost</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-current-cost">
              {formatCurrency(currentQlikCost)}
            </div>
            <p className="text-xs text-muted-foreground">
              {totalCurrentUsers} licensed users
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Recommended PBI Cost</CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-primary" data-testid="text-recommended-cost">
              {formatCurrency(recommendedPowerBICost)}
            </div>
            <p className="text-xs text-muted-foreground">
              {totalRecommendedUsers} optimized licenses
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Avg Utilization</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${getUtilizationColor(avgUtilization)}`} data-testid="text-avg-utilization">
              {avgUtilization.toFixed(0)}%
            </div>
            <p className="text-xs text-muted-foreground">
              Current license usage
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="comparison" className="space-y-4">
        <TabsList data-testid="tabs-license">
          <TabsTrigger value="comparison" data-testid="tab-comparison">Cost Comparison</TabsTrigger>
          <TabsTrigger value="breakdown" data-testid="tab-breakdown">License Breakdown</TabsTrigger>
          <TabsTrigger value="unused" data-testid="tab-unused">Unused Licenses</TabsTrigger>
          <TabsTrigger value="recommendations" data-testid="tab-recommendations">Recommendations</TabsTrigger>
          <TabsTrigger value="roi" data-testid="tab-roi">ROI Calculator</TabsTrigger>
        </TabsList>

        <TabsContent value="comparison" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <PieChart className="h-5 w-5" />
                  Current vs Recommended Allocation
                </CardTitle>
                <CardDescription>Side-by-side license comparison</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">Qlik Licenses (Current)</span>
                    <span className="text-lg font-bold text-red-500" data-testid="text-qlik-total">
                      {formatCurrency(currentQlikCost)}/yr
                    </span>
                  </div>
                  <div className="space-y-2">
                    {qlikLicenses.map((license) => (
                      <div key={license.id} className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">{license.name}</span>
                        <span>{license.currentUsers} users @ ${license.costPerUser}/mo</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-center py-2">
                  <ArrowRight className="h-8 w-8 text-primary" />
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">Power BI Licenses (Recommended)</span>
                    <span className="text-lg font-bold text-green-600" data-testid="text-pbi-total">
                      {formatCurrency(recommendedPowerBICost)}/yr
                    </span>
                  </div>
                  <div className="space-y-2">
                    {powerbiLicenses.map((license) => (
                      <div key={license.id} className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">{license.name}</span>
                        <span>
                          {license.recommendedUsers} {license.id === "fabric-f64" ? "capacity" : "users"} @ ${license.costPerUser}/mo
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5" />
                  Cost Per User Analysis
                </CardTitle>
                <CardDescription>Efficiency metrics comparison</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Qlik Cost Per User (Annual)</span>
                    <span className="font-medium">{formatCurrency(costPerUserQlik)}</span>
                  </div>
                  <Progress value={100} className="h-3 bg-red-100 dark:bg-red-900/30" />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Power BI Cost Per User (Annual)</span>
                    <span className="font-medium">{formatCurrency(costPerUserPBI)}</span>
                  </div>
                  <Progress 
                    value={costPerUserQlik > 0 ? (costPerUserPBI / costPerUserQlik) * 100 : 0} 
                    className="h-3" 
                  />
                </div>

                <div className="pt-4 border-t space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Per-User Savings</span>
                    <Badge variant="default" className="text-lg px-3" data-testid="badge-per-user-savings">
                      {formatCurrency(costPerUserQlik - costPerUserPBI)}/user/yr
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Efficiency Gain</span>
                    <Badge variant="secondary">
                      {costPerUserQlik > 0 ? ((1 - costPerUserPBI / costPerUserQlik) * 100).toFixed(0) : 0}% more efficient
                    </Badge>
                  </div>
                </div>

                <div className="pt-4 border-t">
                  <div className="text-center">
                    <p className="text-sm text-muted-foreground mb-2">User-to-License Ratio</p>
                    <div className="flex justify-around">
                      <div>
                        <p className="text-2xl font-bold">1:1</p>
                        <p className="text-xs text-muted-foreground">Qlik (named)</p>
                      </div>
                      <div>
                        <p className="text-2xl font-bold text-primary">1:1</p>
                        <p className="text-xs text-muted-foreground">Power BI Pro</p>
                      </div>
                      <div>
                        <p className="text-2xl font-bold text-green-600">500:1</p>
                        <p className="text-xs text-muted-foreground">Fabric Capacity</p>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="breakdown" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>License Type Breakdown</CardTitle>
              <CardDescription>Detailed view of all license types and utilization</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>License Type</TableHead>
                    <TableHead>Platform</TableHead>
                    <TableHead className="text-right">Users</TableHead>
                    <TableHead className="text-right">Cost/User/Mo</TableHead>
                    <TableHead className="text-right">Annual Cost</TableHead>
                    <TableHead>Utilization</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {licenseData.map((license) => {
                    const userCount = license.platform === "qlik" ? license.currentUsers : license.recommendedUsers;
                    const annualCost = license.costPerUser * userCount * 12;
                    const utilizationBadge = getUtilizationBadge(license.utilizationPercent);

                    return (
                      <TableRow key={license.id} data-testid={`row-license-${license.id}`}>
                        <TableCell>
                          <div>
                            <p className="font-medium">{license.name}</p>
                            <p className="text-xs text-muted-foreground">{license.description}</p>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={license.platform === "qlik" ? "outline" : "default"}>
                            {license.platform === "qlik" ? "Qlik" : "Power BI"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">{userCount}</TableCell>
                        <TableCell className="text-right">{formatCurrency(license.costPerUser)}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(annualCost)}</TableCell>
                        <TableCell>
                          {license.platform === "qlik" ? (
                            <div className="flex items-center gap-2">
                              <Progress value={license.utilizationPercent} className="w-16 h-2" />
                              <Badge variant={utilizationBadge.variant}>
                                {license.utilizationPercent}%
                              </Badge>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-sm">Projected</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="unused" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-500" />
                Unused License Identification
              </CardTitle>
              <CardDescription>
                Licenses inactive for 60+ days ({unusedLicenses.length} found, {formatCurrency(totalUnusedCost)}/year potential savings)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>License Type</TableHead>
                    <TableHead>Last Active</TableHead>
                    <TableHead className="text-right">Days Inactive</TableHead>
                    <TableHead className="text-right">Monthly Cost</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {unusedLicenses.map((license) => (
                    <TableRow key={license.id} data-testid={`row-unused-${license.id}`}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{license.userName}</p>
                          <p className="text-xs text-muted-foreground">{license.email}</p>
                        </div>
                      </TableCell>
                      <TableCell>{license.licenseType}</TableCell>
                      <TableCell>{license.lastActive}</TableCell>
                      <TableCell className="text-right">
                        <Badge variant={license.daysSinceActive > 90 ? "destructive" : "secondary"}>
                          {license.daysSinceActive} days
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">{formatCurrency(license.monthlyCost)}</TableCell>
                      <TableCell>
                        {license.daysSinceActive > 120 ? (
                          <Badge variant="destructive">Remove</Badge>
                        ) : license.daysSinceActive > 90 ? (
                          <Badge variant="secondary">Review</Badge>
                        ) : (
                          <Badge variant="outline">Monitor</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="recommendations" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb className="h-5 w-5 text-amber-500" />
                License Consolidation Recommendations
              </CardTitle>
              <CardDescription>
                {recommendations.length} recommendations with {formatCurrency(totalRecommendationSavings)} potential annual savings
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {recommendations.map((rec) => {
                const Icon = getTypeIcon(rec.type);
                const priorityBadge = getPriorityBadge(rec.priority);

                return (
                  <div 
                    key={rec.id} 
                    className="flex items-start gap-4 p-4 border rounded-lg"
                    data-testid={`card-recommendation-${rec.id}`}
                  >
                    <div className={`p-2 rounded-lg ${
                      rec.type === "remove" ? "bg-red-100 text-red-600 dark:bg-red-900/30" :
                      rec.type === "consolidation" ? "bg-blue-100 text-blue-600 dark:bg-blue-900/30" :
                      rec.type === "downgrade" ? "bg-green-100 text-green-600 dark:bg-green-900/30" :
                      "bg-purple-100 text-purple-600 dark:bg-purple-900/30"
                    }`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <h4 className="font-medium">{rec.title}</h4>
                        <Badge variant={priorityBadge.variant}>
                          {rec.priority} priority
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">{rec.description}</p>
                      <div className="flex items-center gap-4 text-sm">
                        <span className="flex items-center gap-1">
                          <Users className="h-4 w-4" />
                          {rec.affectedUsers} users
                        </span>
                        {rec.potentialSavings > 0 && (
                          <span className="flex items-center gap-1 text-green-600">
                            <TrendingDown className="h-4 w-4" />
                            {formatCurrency(rec.potentialSavings)}/year savings
                          </span>
                        )}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" data-testid={`button-apply-${rec.id}`}>
                      Apply
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="roi" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Calculator className="h-5 w-5" />
                  ROI Calculator
                </CardTitle>
                <CardDescription>Calculate return on license optimization investment</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="implementation-cost">Implementation Cost ($)</Label>
                  <Input
                    id="implementation-cost"
                    type="number"
                    value={roiInputs.implementationCost}
                    onChange={(e) => setRoiInputs({ ...roiInputs, implementationCost: Number(e.target.value) })}
                    data-testid="input-implementation-cost"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="migration-months">Migration Timeline (months)</Label>
                  <Input
                    id="migration-months"
                    type="number"
                    value={roiInputs.migrationMonths}
                    onChange={(e) => setRoiInputs({ ...roiInputs, migrationMonths: Number(e.target.value) })}
                    data-testid="input-migration-months"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="maintenance-reduction">Annual Maintenance Reduction ($)</Label>
                  <Input
                    id="maintenance-reduction"
                    type="number"
                    value={roiInputs.annualMaintenanceReduction}
                    onChange={(e) => setRoiInputs({ ...roiInputs, annualMaintenanceReduction: Number(e.target.value) })}
                    data-testid="input-maintenance-reduction"
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>ROI Results</CardTitle>
                <CardDescription>Projected return on optimization investment</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-2 gap-4">
                  <div className="text-center p-4 bg-muted rounded-lg">
                    <p className="text-sm text-muted-foreground mb-1">Payback Period</p>
                    <p className="text-3xl font-bold text-primary" data-testid="text-payback-period">
                      {roiPaybackMonths} mo
                    </p>
                  </div>
                  <div className="text-center p-4 bg-muted rounded-lg">
                    <p className="text-sm text-muted-foreground mb-1">3-Year ROI</p>
                    <p className="text-3xl font-bold text-green-600" data-testid="text-3yr-roi">
                      {threeYearROI.toFixed(0)}%
                    </p>
                  </div>
                </div>

                <div className="space-y-3 pt-4 border-t">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Year 1 License Savings</span>
                    <span className="font-medium text-green-600">{formatCurrency(annualSavings)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Year 1 Maintenance Savings</span>
                    <span className="font-medium text-green-600">{formatCurrency(roiInputs.annualMaintenanceReduction)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Implementation Cost</span>
                    <span className="font-medium text-red-500">-{formatCurrency(roiInputs.implementationCost)}</span>
                  </div>
                  <div className="flex justify-between pt-3 border-t">
                    <span className="font-medium">Year 1 Net Benefit</span>
                    <span className="font-bold text-green-600" data-testid="text-year1-benefit">
                      {formatCurrency(annualSavings + roiInputs.annualMaintenanceReduction - roiInputs.implementationCost)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium">3-Year Total Benefit</span>
                    <span className="font-bold text-green-600" data-testid="text-3yr-benefit">
                      {formatCurrency((annualSavings + roiInputs.annualMaintenanceReduction) * 3 - roiInputs.implementationCost)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
