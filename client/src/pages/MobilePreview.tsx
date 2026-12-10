import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { MobileReadinessResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Smartphone,
  Tablet,
  RotateCw,
  CheckCircle,
  AlertTriangle,
  Download,
  Eye,
  MousePointer,
  Type,
  Zap,
  AlertCircle,
  Lightbulb,
  MonitorSmartphone,
  Layout,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { exportToHTML } from "@/lib/exportUtils";

interface DeviceConfig {
  id: string;
  name: string;
  width: number;
  height: number;
  icon: typeof Smartphone;
  type: "phone" | "tablet";
}

interface Dashboard {
  id: string;
  name: string;
  compatibilityScore: number;
  issues: MobileIssue[];
  touchAreas: TouchArea[];
  textAnalysis: TextAnalysis;
  performanceEstimate: PerformanceEstimate;
}

interface MobileIssue {
  id: string;
  severity: "error" | "warning" | "info";
  title: string;
  description: string;
  element: string;
}

interface TouchArea {
  id: string;
  name: string;
  size: "adequate" | "small" | "too-small";
  position: { x: number; y: number };
}

interface TextAnalysis {
  overallScore: number;
  smallTextCount: number;
  goodTextCount: number;
  recommendations: string[];
}

interface PerformanceEstimate {
  loadTime: number;
  interactiveTime: number;
  memoryUsage: string;
  dataTransfer: string;
  rating: "excellent" | "good" | "fair" | "poor";
}

interface OptimizationSuggestion {
  id: string;
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  impact: string;
}

const devices: DeviceConfig[] = [
  { id: "iphone", name: "iPhone 14 Pro", width: 393, height: 852, icon: Smartphone, type: "phone" },
  { id: "ipad", name: "iPad Pro 11\"", width: 834, height: 1194, icon: Tablet, type: "tablet" },
  { id: "android-phone", name: "Samsung Galaxy S23", width: 360, height: 780, icon: Smartphone, type: "phone" },
  { id: "android-tablet", name: "Samsung Galaxy Tab S8", width: 800, height: 1280, icon: Tablet, type: "tablet" },
];

const demoDashboards: Dashboard[] = [
  {
    id: "sales-dashboard",
    name: "Sales Performance Dashboard",
    compatibilityScore: 85,
    issues: [
      { id: "1", severity: "warning", title: "Dense data table", description: "Table has 12 columns which may be difficult to read on mobile", element: "SalesDataTable" },
      { id: "2", severity: "info", title: "Horizontal scroll needed", description: "Chart exceeds viewport width in portrait mode", element: "RevenueChart" },
      { id: "3", severity: "warning", title: "Small touch targets", description: "Filter buttons are 32px, recommended minimum is 44px", element: "FilterPanel" },
    ],
    touchAreas: [
      { id: "t1", name: "Main Menu", size: "adequate", position: { x: 10, y: 10 } },
      { id: "t2", name: "Date Filter", size: "small", position: { x: 50, y: 80 } },
      { id: "t3", name: "Chart Legend", size: "too-small", position: { x: 70, y: 150 } },
      { id: "t4", name: "Export Button", size: "adequate", position: { x: 90, y: 10 } },
    ],
    textAnalysis: {
      overallScore: 78,
      smallTextCount: 4,
      goodTextCount: 18,
      recommendations: [
        "Increase font size of axis labels from 10px to 14px",
        "Consider using abbreviations for long column headers",
        "Enable text wrapping for data cells",
      ],
    },
    performanceEstimate: {
      loadTime: 2.3,
      interactiveTime: 3.1,
      memoryUsage: "45 MB",
      dataTransfer: "1.2 MB",
      rating: "good",
    },
  },
  {
    id: "executive-summary",
    name: "Executive Summary",
    compatibilityScore: 92,
    issues: [
      { id: "1", severity: "info", title: "Large images", description: "Hero image could be optimized for mobile", element: "HeaderImage" },
    ],
    touchAreas: [
      { id: "t1", name: "KPI Cards", size: "adequate", position: { x: 20, y: 40 } },
      { id: "t2", name: "Navigation", size: "adequate", position: { x: 10, y: 10 } },
      { id: "t3", name: "Drill-down", size: "adequate", position: { x: 60, y: 120 } },
    ],
    textAnalysis: {
      overallScore: 94,
      smallTextCount: 1,
      goodTextCount: 24,
      recommendations: [
        "All text sizes meet accessibility standards",
      ],
    },
    performanceEstimate: {
      loadTime: 1.5,
      interactiveTime: 1.8,
      memoryUsage: "28 MB",
      dataTransfer: "650 KB",
      rating: "excellent",
    },
  },
  {
    id: "operations-monitor",
    name: "Operations Monitor",
    compatibilityScore: 68,
    issues: [
      { id: "1", severity: "error", title: "Fixed width layout", description: "Dashboard uses fixed 1200px width, will not adapt to mobile", element: "MainContainer" },
      { id: "2", severity: "error", title: "Mouse-only interactions", description: "Tooltips require hover which is unavailable on touch devices", element: "DataVisualization" },
      { id: "3", severity: "warning", title: "Complex nested tables", description: "Nested data grids are difficult to navigate on mobile", element: "OperationsGrid" },
      { id: "4", severity: "warning", title: "Small icons", description: "Action icons are 16px, may be hard to tap accurately", element: "ActionBar" },
      { id: "5", severity: "info", title: "High data density", description: "Consider progressive disclosure for mobile", element: "MetricsPanel" },
    ],
    touchAreas: [
      { id: "t1", name: "Action Buttons", size: "too-small", position: { x: 80, y: 20 } },
      { id: "t2", name: "Row Selection", size: "small", position: { x: 5, y: 100 } },
      { id: "t3", name: "Pagination", size: "small", position: { x: 50, y: 180 } },
    ],
    textAnalysis: {
      overallScore: 55,
      smallTextCount: 12,
      goodTextCount: 8,
      recommendations: [
        "Increase minimum font size from 9px to 14px",
        "Use responsive typography scale",
        "Add line-height for better readability",
        "Reduce information density for mobile view",
      ],
    },
    performanceEstimate: {
      loadTime: 4.2,
      interactiveTime: 5.8,
      memoryUsage: "82 MB",
      dataTransfer: "3.5 MB",
      rating: "poor",
    },
  },
  {
    id: "financial-analysis",
    name: "Financial Analysis",
    compatibilityScore: 76,
    issues: [
      { id: "1", severity: "warning", title: "Wide pivot table", description: "Pivot table exceeds mobile viewport", element: "FinancialPivot" },
      { id: "2", severity: "warning", title: "Small filter chips", description: "Multi-select filters are 28px height", element: "FilterChips" },
      { id: "3", severity: "info", title: "Chart resizing needed", description: "Waterfall chart may need simplified mobile version", element: "WaterfallChart" },
    ],
    touchAreas: [
      { id: "t1", name: "Period Selector", size: "adequate", position: { x: 30, y: 60 } },
      { id: "t2", name: "Metric Cards", size: "adequate", position: { x: 15, y: 90 } },
      { id: "t3", name: "Filter Panel", size: "small", position: { x: 85, y: 15 } },
    ],
    textAnalysis: {
      overallScore: 72,
      smallTextCount: 6,
      goodTextCount: 15,
      recommendations: [
        "Currency values should use larger font for emphasis",
        "Consider abbreviating large numbers (e.g., 1.2M)",
      ],
    },
    performanceEstimate: {
      loadTime: 2.8,
      interactiveTime: 3.5,
      memoryUsage: "52 MB",
      dataTransfer: "1.8 MB",
      rating: "fair",
    },
  },
];

const demoOptimizations: OptimizationSuggestion[] = [
  {
    id: "opt1",
    priority: "high",
    title: "Implement responsive breakpoints",
    description: "Add CSS breakpoints at 768px and 480px to adapt layout for tablets and phones",
    impact: "+15 compatibility score",
  },
  {
    id: "opt2",
    priority: "high",
    title: "Increase touch target sizes",
    description: "Ensure all interactive elements are at least 44x44 pixels for reliable touch interaction",
    impact: "+10 compatibility score",
  },
  {
    id: "opt3",
    priority: "medium",
    title: "Optimize images for mobile",
    description: "Use responsive images with srcset to serve appropriately sized images based on device",
    impact: "-40% load time",
  },
  {
    id: "opt4",
    priority: "medium",
    title: "Implement progressive loading",
    description: "Load critical content first, defer non-essential data and visualizations",
    impact: "-1.5s time to interactive",
  },
  {
    id: "opt5",
    priority: "low",
    title: "Add gesture support",
    description: "Implement swipe gestures for navigation and pinch-to-zoom for detailed views",
    impact: "Improved UX",
  },
  {
    id: "opt6",
    priority: "low",
    title: "Enable offline mode",
    description: "Cache essential data for offline access using service workers",
    impact: "Better reliability",
  },
];

const demoLayoutRecommendations = [
  { id: "1", title: "Stack cards vertically", description: "Convert horizontal card layouts to vertical stacks on mobile" },
  { id: "2", title: "Use collapsible sections", description: "Group related content in expandable accordion panels" },
  { id: "3", title: "Simplify navigation", description: "Replace top nav with hamburger menu on mobile" },
  { id: "4", title: "Prioritize key metrics", description: "Show most important KPIs first, hide secondary data" },
  { id: "5", title: "Use mobile-optimized charts", description: "Switch to simplified chart types on smaller screens" },
];

function getSeverityColor(severity: string) {
  switch (severity) {
    case "error": return "text-red-500";
    case "warning": return "text-yellow-500";
    case "info": return "text-blue-500";
    default: return "text-muted-foreground";
  }
}

function getSeverityIcon(severity: string) {
  switch (severity) {
    case "error": return AlertCircle;
    case "warning": return AlertTriangle;
    case "info": return Lightbulb;
    default: return Lightbulb;
  }
}

function getTouchSizeColor(size: string) {
  switch (size) {
    case "adequate": return "bg-green-500";
    case "small": return "bg-yellow-500";
    case "too-small": return "bg-red-500";
    default: return "bg-gray-500";
  }
}

function getPerformanceColor(rating: string) {
  switch (rating) {
    case "excellent": return "text-green-600";
    case "good": return "text-blue-600";
    case "fair": return "text-yellow-600";
    case "poor": return "text-red-600";
    default: return "text-muted-foreground";
  }
}

function getScoreColor(score: number) {
  if (score >= 85) return "text-green-600";
  if (score >= 70) return "text-yellow-600";
  if (score >= 50) return "text-orange-500";
  return "text-red-500";
}

export default function MobilePreview() {
  const { isDemoMode } = useDemoMode();
  const [selectedDevice, setSelectedDevice] = useState(devices[0].id);
  const [isLandscape, setIsLandscape] = useState(false);
  const [selectedDashboard, setSelectedDashboard] = useState(demoDashboards[0].id);
  const [showTouchAreas, setShowTouchAreas] = useState(true);

  const device = devices.find(d => d.id === selectedDevice) || devices[0];
  const dashboards = isDemoMode ? demoDashboards : [];
  const dashboard = dashboards.find(d => d.id === selectedDashboard);
  const optimizations = isDemoMode ? demoOptimizations : [];
  const layoutRecommendations = isDemoMode ? demoLayoutRecommendations : [];

  const deviceWidth = isLandscape ? device.height : device.width;
  const deviceHeight = isLandscape ? device.width : device.height;
  const previewScale = Math.min(320 / deviceWidth, 480 / deviceHeight);

  const readinessPayload = {
    dashboards: dashboards.map((d) => ({
      id: d.id,
      name: d.name,
      issues: d.issues.map((i) => ({ severity: i.severity })),
      touchAreas: d.touchAreas.map((t) => ({ size: t.size })),
      textAnalysis: {
        smallTextCount: d.textAnalysis.smallTextCount,
        goodTextCount: d.textAnalysis.goodTextCount,
      },
      performance: {
        loadTime: d.performanceEstimate.loadTime,
        interactiveTime: d.performanceEstimate.interactiveTime,
      },
    })),
  };

  const { data: liveReadiness, isLoading: readinessLoading } =
    useQuery<MobileReadinessResult>({
      queryKey: ["/api/analytics/mobile-preview", dashboards.length],
      queryFn: async () => {
        const res = await apiRequest(
          "POST",
          "/api/analytics/mobile-preview",
          readinessPayload,
        );
        return res.json();
      },
    });

  const handleExportReport = () => {
    if (!dashboard) return;

    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 900px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Mobile Readiness Report</h1>
        <p style="color: #666;">Dashboard: ${dashboard.name}</p>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 12px; margin: 30px 0; text-align: center;">
          <h2 style="margin: 0 0 10px 0;">Mobile Compatibility Score</h2>
          <div style="font-size: 64px; font-weight: bold;">${dashboard.compatibilityScore}</div>
          <div style="font-size: 18px; opacity: 0.9;">out of 100</div>
        </div>

        <h2 style="color: #1a365d;">Device Tested</h2>
        <p><strong>${device.name}</strong> - ${isLandscape ? "Landscape" : "Portrait"} (${deviceWidth}x${deviceHeight})</p>

        <h2 style="color: #1a365d;">Performance Metrics</h2>
        <ul>
          <li>Load Time: ${dashboard.performanceEstimate.loadTime}s</li>
          <li>Time to Interactive: ${dashboard.performanceEstimate.interactiveTime}s</li>
          <li>Memory Usage: ${dashboard.performanceEstimate.memoryUsage}</li>
          <li>Data Transfer: ${dashboard.performanceEstimate.dataTransfer}</li>
          <li>Rating: ${dashboard.performanceEstimate.rating.toUpperCase()}</li>
        </ul>

        <h2 style="color: #1a365d;">Text Readability</h2>
        <p>Score: ${dashboard.textAnalysis.overallScore}/100</p>
        <ul>
          ${dashboard.textAnalysis.recommendations.map(r => `<li>${r}</li>`).join("")}
        </ul>

        <h2 style="color: #1a365d;">Issues Found (${dashboard.issues.length})</h2>
        ${dashboard.issues.map(issue => `
          <div style="background: #f7fafc; padding: 15px; border-radius: 8px; margin: 10px 0; border-left: 4px solid ${issue.severity === "error" ? "#f56565" : issue.severity === "warning" ? "#ecc94b" : "#4299e1"};">
            <strong>${issue.title}</strong> (${issue.severity.toUpperCase()})
            <p style="margin: 5px 0 0 0; color: #666;">${issue.description}</p>
            <p style="margin: 5px 0 0 0; color: #888; font-size: 12px;">Element: ${issue.element}</p>
          </div>
        `).join("")}

        <h2 style="color: #1a365d;">Optimization Suggestions</h2>
        ${optimizations.map(opt => `
          <div style="background: #f7fafc; padding: 15px; border-radius: 8px; margin: 10px 0;">
            <strong>${opt.title}</strong> <span style="color: ${opt.priority === "high" ? "#e53e3e" : opt.priority === "medium" ? "#dd6b20" : "#38a169"}; font-size: 12px;">[${opt.priority.toUpperCase()}]</span>
            <p style="margin: 5px 0 0 0; color: #666;">${opt.description}</p>
            <p style="margin: 5px 0 0 0; color: #38a169; font-size: 12px;">Impact: ${opt.impact}</p>
          </div>
        `).join("")}

        <div style="margin-top: 40px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, `mobile-readiness-${dashboard.id}.html`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3">
            <MonitorSmartphone className="h-7 w-7 text-primary" />
            Mobile Preview Tool
          </h1>
          <p className="text-muted-foreground">
            Preview and analyze how dashboards appear on mobile devices
          </p>
        </div>
        <Button
          onClick={handleExportReport}
          disabled={!dashboard}
          data-testid="button-export-report"
        >
          <Download className="mr-2 h-4 w-4" />
          Export Mobile Readiness Report
        </Button>
      </div>

      <Card data-testid="card-live-readiness">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Zap className="h-5 w-5 text-primary" />
            Live Mobile Readiness Analysis
          </CardTitle>
          <CardDescription>
            Deterministic scores derived from the same backend engine that runs in production
            (POST /api/analytics/mobile-preview).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {readinessLoading || !liveReadiness ? (
            <p className="text-sm text-muted-foreground" data-testid="text-readiness-loading">
              Computing readiness scores…
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-4">
              <div data-testid="stat-avg-score">
                <div className="text-2xl font-semibold">
                  {liveReadiness.averageScore}
                </div>
                <div className="text-xs text-muted-foreground">Average score</div>
              </div>
              <div data-testid="stat-ready">
                <div className="text-2xl font-semibold text-green-600">
                  {liveReadiness.readyForMobile}
                </div>
                <div className="text-xs text-muted-foreground">Ready</div>
              </div>
              <div data-testid="stat-needs-work">
                <div className="text-2xl font-semibold text-yellow-600">
                  {liveReadiness.needsWork}
                </div>
                <div className="text-xs text-muted-foreground">Needs work</div>
              </div>
              <div data-testid="stat-not-ready">
                <div className="text-2xl font-semibold text-red-600">
                  {liveReadiness.notReady}
                </div>
                <div className="text-xs text-muted-foreground">Not ready</div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Device Selection</CardTitle>
              <CardDescription>Choose a device to preview</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Device</Label>
                <Select value={selectedDevice} onValueChange={setSelectedDevice} data-testid="select-device">
                  <SelectTrigger data-testid="select-device-trigger">
                    <SelectValue placeholder="Select device" />
                  </SelectTrigger>
                  <SelectContent>
                    {devices.map((d) => (
                      <SelectItem key={d.id} value={d.id} data-testid={`select-device-option-${d.id}`}>
                        <div className="flex items-center gap-2">
                          <d.icon className="h-4 w-4" />
                          {d.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <RotateCw className="h-4 w-4 text-muted-foreground" />
                  <Label htmlFor="orientation">Landscape Mode</Label>
                </div>
                <Switch
                  id="orientation"
                  checked={isLandscape}
                  onCheckedChange={setIsLandscape}
                  data-testid="switch-orientation"
                />
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MousePointer className="h-4 w-4 text-muted-foreground" />
                  <Label htmlFor="touch-areas">Show Touch Areas</Label>
                </div>
                <Switch
                  id="touch-areas"
                  checked={showTouchAreas}
                  onCheckedChange={setShowTouchAreas}
                  data-testid="switch-touch-areas"
                />
              </div>

              <div className="pt-2 border-t">
                <div className="text-sm text-muted-foreground">
                  Resolution: {deviceWidth} x {deviceHeight}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Dashboard</CardTitle>
              <CardDescription>Select dashboard to preview</CardDescription>
            </CardHeader>
            <CardContent>
              <Select
                value={selectedDashboard}
                onValueChange={setSelectedDashboard}
                disabled={!isDemoMode}
                data-testid="select-dashboard"
              >
                <SelectTrigger data-testid="select-dashboard-trigger">
                  <SelectValue placeholder={isDemoMode ? "Select dashboard" : "No dashboards available"} />
                </SelectTrigger>
                <SelectContent>
                  {dashboards.map((d) => (
                    <SelectItem key={d.id} value={d.id} data-testid={`select-dashboard-option-${d.id}`}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {dashboard && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center justify-between">
                  Compatibility Score
                  <span className={`text-3xl font-bold ${getScoreColor(dashboard.compatibilityScore)}`}>
                    {dashboard.compatibilityScore}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Progress value={dashboard.compatibilityScore} className="h-3" />
                <div className="mt-4 grid grid-cols-3 gap-2 text-center text-sm">
                  <div>
                    <div className="font-semibold text-red-500">
                      {dashboard.issues.filter(i => i.severity === "error").length}
                    </div>
                    <div className="text-muted-foreground">Errors</div>
                  </div>
                  <div>
                    <div className="font-semibold text-yellow-500">
                      {dashboard.issues.filter(i => i.severity === "warning").length}
                    </div>
                    <div className="text-muted-foreground">Warnings</div>
                  </div>
                  <div>
                    <div className="font-semibold text-blue-500">
                      {dashboard.issues.filter(i => i.severity === "info").length}
                    </div>
                    <div className="text-muted-foreground">Info</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Eye className="h-5 w-5 text-primary" />
                Device Preview
              </CardTitle>
              <CardDescription>
                {device.name} - {isLandscape ? "Landscape" : "Portrait"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex justify-center">
                <div
                  className="relative bg-gray-900 rounded-3xl p-2 shadow-2xl"
                  style={{
                    width: deviceWidth * previewScale + 20,
                    height: deviceHeight * previewScale + 20,
                  }}
                  data-testid="device-preview-frame"
                >
                  <div
                    className="bg-background rounded-2xl overflow-hidden relative"
                    style={{
                      width: deviceWidth * previewScale,
                      height: deviceHeight * previewScale,
                    }}
                  >
                    {dashboard ? (
                      <div className="w-full h-full p-2 overflow-hidden">
                        <div className="bg-primary/10 h-8 rounded-t-lg flex items-center px-2 gap-1">
                          <div className="w-2 h-2 rounded-full bg-primary/30" />
                          <div className="w-2 h-2 rounded-full bg-primary/30" />
                          <div className="w-2 h-2 rounded-full bg-primary/30" />
                          <div className="flex-1 text-center text-xs text-muted-foreground truncate">
                            {dashboard.name}
                          </div>
                        </div>
                        <div className="bg-muted/30 flex-1 p-2 space-y-2" style={{ height: "calc(100% - 2rem)" }}>
                          <div className="grid grid-cols-2 gap-1">
                            <div className="bg-card rounded p-1 h-12" />
                            <div className="bg-card rounded p-1 h-12" />
                          </div>
                          <div className="bg-card rounded p-1 h-20" />
                          <div className="bg-card rounded p-1 h-16" />
                          <div className="grid grid-cols-3 gap-1">
                            <div className="bg-card rounded p-1 h-10" />
                            <div className="bg-card rounded p-1 h-10" />
                            <div className="bg-card rounded p-1 h-10" />
                          </div>
                        </div>
                        {showTouchAreas && dashboard.touchAreas.map((area) => (
                          <div
                            key={area.id}
                            className={`absolute w-4 h-4 rounded-full ${getTouchSizeColor(area.size)} opacity-60 border-2 border-white`}
                            style={{
                              left: `${area.position.x}%`,
                              top: `${area.position.y}%`,
                              transform: "translate(-50%, -50%)",
                            }}
                            title={`${area.name}: ${area.size}`}
                            data-testid={`touch-area-${area.id}`}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                        <div className="text-center">
                          <Smartphone className="h-12 w-12 mx-auto mb-2 opacity-50" />
                          <p className="text-sm">No dashboard available to preview</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {showTouchAreas && dashboard && (
                <div className="mt-4 flex justify-center gap-4 text-sm">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-green-500" />
                    <span>Adequate</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-yellow-500" />
                    <span>Small</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-red-500" />
                    <span>Too Small</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {dashboard && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card data-testid="card-performance-load-time">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4 text-primary" />
                  Load Time
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold ${getPerformanceColor(dashboard.performanceEstimate.rating)}`}>
                  {dashboard.performanceEstimate.loadTime}s
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Target: &lt; 3s on 4G
                </p>
              </CardContent>
            </Card>

            <Card data-testid="card-performance-interactive">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <MousePointer className="h-4 w-4 text-primary" />
                  Time to Interactive
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold ${getPerformanceColor(dashboard.performanceEstimate.rating)}`}>
                  {dashboard.performanceEstimate.interactiveTime}s
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Target: &lt; 5s on 4G
                </p>
              </CardContent>
            </Card>

            <Card data-testid="card-text-readability">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Type className="h-4 w-4 text-primary" />
                  Text Readability
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold ${getScoreColor(dashboard.textAnalysis.overallScore)}`}>
                  {dashboard.textAnalysis.overallScore}%
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {dashboard.textAnalysis.smallTextCount} elements need adjustment
                </p>
              </CardContent>
            </Card>

            <Card data-testid="card-data-transfer">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Layout className="h-4 w-4 text-primary" />
                  Data Transfer
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {dashboard.performanceEstimate.dataTransfer}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Memory: {dashboard.performanceEstimate.memoryUsage}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-yellow-500" />
                  Mobile-Specific Issues
                  <Badge variant="outline">{dashboard.issues.length}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {dashboard.issues.length === 0 ? (
                    <div className="flex items-center gap-2 text-green-600">
                      <CheckCircle className="h-5 w-5" />
                      <span>No issues detected</span>
                    </div>
                  ) : (
                    dashboard.issues.map((issue) => {
                      const Icon = getSeverityIcon(issue.severity);
                      return (
                        <div
                          key={issue.id}
                          className="flex items-start gap-3 p-3 rounded-lg bg-muted/50"
                          data-testid={`issue-${issue.id}`}
                        >
                          <Icon className={`h-5 w-5 mt-0.5 flex-shrink-0 ${getSeverityColor(issue.severity)}`} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{issue.title}</span>
                              <Badge
                                variant={issue.severity === "error" ? "destructive" : issue.severity === "warning" ? "secondary" : "outline"}
                              >
                                {issue.severity}
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground mt-1">{issue.description}</p>
                            <p className="text-xs text-muted-foreground mt-1">Element: {issue.element}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center gap-2">
                  <Layout className="h-5 w-5 text-primary" />
                  Layout Recommendations
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {layoutRecommendations.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex items-start gap-3 p-3 rounded-lg bg-muted/50"
                      data-testid={`layout-rec-${rec.id}`}
                    >
                      <CheckCircle className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
                      <div>
                        <span className="font-medium">{rec.title}</span>
                        <p className="text-sm text-muted-foreground mt-1">{rec.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Lightbulb className="h-5 w-5 text-yellow-500" />
                Optimization Suggestions
              </CardTitle>
              <CardDescription>
                Recommendations to improve mobile compatibility
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {optimizations.map((opt) => (
                  <div
                    key={opt.id}
                    className="p-4 rounded-lg border bg-card"
                    data-testid={`optimization-${opt.id}`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-medium">{opt.title}</span>
                      <Badge
                        variant={opt.priority === "high" ? "destructive" : opt.priority === "medium" ? "secondary" : "outline"}
                      >
                        {opt.priority}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{opt.description}</p>
                    <div className="mt-3 pt-3 border-t">
                      <span className="text-xs font-medium text-green-600">Impact: {opt.impact}</span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Type className="h-5 w-5 text-primary" />
                Text Readability Analysis
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium">Overall Readability Score</span>
                    <span className={`text-xl font-bold ${getScoreColor(dashboard.textAnalysis.overallScore)}`}>
                      {dashboard.textAnalysis.overallScore}%
                    </span>
                  </div>
                  <Progress value={dashboard.textAnalysis.overallScore} className="h-2 mb-4" />
                  <div className="grid grid-cols-2 gap-4 text-center">
                    <div className="p-3 rounded-lg bg-green-50 dark:bg-green-950/30">
                      <div className="text-2xl font-bold text-green-600">{dashboard.textAnalysis.goodTextCount}</div>
                      <div className="text-xs text-muted-foreground">Good Size</div>
                    </div>
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30">
                      <div className="text-2xl font-bold text-red-600">{dashboard.textAnalysis.smallTextCount}</div>
                      <div className="text-xs text-muted-foreground">Too Small</div>
                    </div>
                  </div>
                </div>
                <div>
                  <span className="text-sm font-medium">Recommendations</span>
                  <ul className="mt-2 space-y-2">
                    {dashboard.textAnalysis.recommendations.map((rec, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm" data-testid={`text-rec-${idx}`}>
                        <CheckCircle className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                        <span className="text-muted-foreground">{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}

    </div>
  );
}
