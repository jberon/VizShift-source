import { useState, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  Bell,
  AlertTriangle,
  ArrowRight,
  Copy,
  Download,
  Play,
  CheckCircle2,
  XCircle,
  Info,
  Lightbulb,
  RefreshCw,
  Zap,
  Mail,
  Clock,
  Users,
  Settings,
  TrendingUp,
  TrendingDown,
  Target,
  BarChart3,
  Activity,
  Workflow,
  FileText,
  Send,
  MessageSquare,
  Calendar,
  Shield,
  Package,
  DollarSign,
  AlertCircle,
  Plus,
  Trash2
} from "lucide-react";

interface QlikAlert {
  name: string;
  conditionExpression: string;
  triggerMeasure: string;
  thresholdValue: string;
  recipients: string;
  schedule: string;
}

interface ConversionResult {
  alertName: string;
  originalCondition: string;
  alertType: string;
  migrationComplexity: "Low" | "Medium" | "High";
  powerBIApproach: string;
  configurationSteps: string[];
  limitations: string[];
  powerAutomateRequired: boolean;
  recipientMapping: { qlikUser: string; powerBIUser: string }[];
}

interface ConversionRule {
  qlikPattern: string;
  powerBIApproach: string;
  complexity: "Low" | "Medium" | "High";
  category: string;
  notes: string;
  powerAutomateRequired: boolean;
}

interface SampleAlert {
  id: string;
  name: string;
  type: string;
  conditionExpression: string;
  triggerMeasure: string;
  thresholdValue: string;
  recipients: string;
  schedule: string;
  description: string;
}

interface RecipientMapping {
  id: string;
  qlikUser: string;
  powerBIUser: string;
  notificationType: string;
}

const conversionRulesTable: ConversionRule[] = [
  { qlikPattern: "Simple threshold (Value > X)", powerBIApproach: "Dashboard tile alert", complexity: "Low", category: "Threshold Alerts", notes: "Direct mapping to Power BI data alerts on dashboard tiles", powerAutomateRequired: false },
  { qlikPattern: "Value below minimum (Value < X)", powerBIApproach: "Dashboard tile alert with lower bound", complexity: "Low", category: "Threshold Alerts", notes: "Configure 'below' threshold on dashboard tile", powerAutomateRequired: false },
  { qlikPattern: "Value range (X < Value < Y)", powerBIApproach: "Two dashboard alerts or Power Automate", complexity: "Medium", category: "Threshold Alerts", notes: "May need Power Automate for combined logic", powerAutomateRequired: true },
  { qlikPattern: "YoY comparison (Value vs PriorYear)", powerBIApproach: "Custom DAX measure + Dashboard alert", complexity: "Medium", category: "Comparison Alerts", notes: "Create comparison measure, then set alert on result", powerAutomateRequired: false },
  { qlikPattern: "MoM change percentage", powerBIApproach: "Custom DAX measure + Dashboard alert", complexity: "Medium", category: "Comparison Alerts", notes: "Build percentage change measure first", powerAutomateRequired: false },
  { qlikPattern: "Multi-condition AND (A > X AND B < Y)", powerBIApproach: "Power Automate with multiple conditions", complexity: "High", category: "Complex Conditions", notes: "Power Automate required for complex logic", powerAutomateRequired: true },
  { qlikPattern: "Multi-condition OR (A > X OR B < Y)", powerBIApproach: "Power Automate or separate alerts", complexity: "High", category: "Complex Conditions", notes: "Can use multiple dashboard alerts as alternative", powerAutomateRequired: true },
  { qlikPattern: "Trend detection (3 consecutive)", powerBIApproach: "Anomaly detection or Power Automate", complexity: "High", category: "Trend Alerts", notes: "Use Power BI anomaly detection if available", powerAutomateRequired: true },
  { qlikPattern: "Email distribution list", powerBIApproach: "Alert settings + Microsoft 365 groups", complexity: "Low", category: "Distribution", notes: "Map Qlik users to M365 groups", powerAutomateRequired: false },
  { qlikPattern: "Scheduled daily check", powerBIApproach: "Dashboard alert with daily frequency", complexity: "Low", category: "Scheduling", notes: "Configure alert frequency in Power BI", powerAutomateRequired: false },
  { qlikPattern: "Hourly monitoring", powerBIApproach: "Power Automate scheduled flow", complexity: "Medium", category: "Scheduling", notes: "Power BI alerts limited to once per 24h; use Power Automate for hourly", powerAutomateRequired: true },
  { qlikPattern: "Variance from target", powerBIApproach: "Variance measure + Dashboard alert", complexity: "Medium", category: "Comparison Alerts", notes: "Create variance measure comparing actual to target", powerAutomateRequired: false },
  { qlikPattern: "Percentage threshold (% > X)", powerBIApproach: "Percentage measure + Dashboard alert", complexity: "Low", category: "Threshold Alerts", notes: "Ensure measure returns percentage format", powerAutomateRequired: false },
  { qlikPattern: "Null/missing data alert", powerBIApproach: "Power Automate with data refresh check", complexity: "High", category: "Data Quality", notes: "Monitor data freshness via Power Automate", powerAutomateRequired: true },
  { qlikPattern: "Count threshold (Count > X)", powerBIApproach: "Count measure + Dashboard alert", complexity: "Low", category: "Threshold Alerts", notes: "Use COUNTROWS or COUNT measure", powerAutomateRequired: false },
  { qlikPattern: "Text field change detection", powerBIApproach: "Power Automate + SharePoint/Dataverse", complexity: "High", category: "Change Detection", notes: "Requires external data comparison", powerAutomateRequired: true },
  { qlikPattern: "Moving average breach", powerBIApproach: "Rolling average measure + alert", complexity: "Medium", category: "Trend Alerts", notes: "Create moving average DAX measure", powerAutomateRequired: false },
  { qlikPattern: "Teams notification on alert", powerBIApproach: "Power Automate + Teams connector", complexity: "Medium", category: "Distribution", notes: "Use Power Automate Teams action", powerAutomateRequired: true },
  { qlikPattern: "Webhook/API trigger", powerBIApproach: "Power Automate HTTP action", complexity: "High", category: "Integration", notes: "Full Power Automate flow required", powerAutomateRequired: true },
  { qlikPattern: "Custom email template", powerBIApproach: "Power Automate + Outlook connector", complexity: "Medium", category: "Distribution", notes: "Power Automate allows custom email formatting", powerAutomateRequired: true },
];

const sampleAlerts: SampleAlert[] = [
  {
    id: "sales-threshold",
    name: "Sales Below Threshold Alert",
    type: "Threshold",
    conditionExpression: "Sum(Sales) < 50000",
    triggerMeasure: "Total Sales",
    thresholdValue: "50000",
    recipients: "sales-team@company.com, manager@company.com",
    schedule: "Daily at 8:00 AM",
    description: "Alerts when daily sales fall below the minimum threshold"
  },
  {
    id: "inventory-low",
    name: "Low Inventory Alert",
    type: "Threshold",
    conditionExpression: "Sum(Inventory) < 100",
    triggerMeasure: "Inventory Count",
    thresholdValue: "100",
    recipients: "warehouse@company.com, procurement@company.com",
    schedule: "Every 4 hours",
    description: "Monitors inventory levels and alerts when stock is running low"
  },
  {
    id: "daily-kpi",
    name: "Daily KPI Performance Check",
    type: "Comparison",
    conditionExpression: "Sum(Revenue)/Sum(Target) < 0.9",
    triggerMeasure: "KPI Achievement Rate",
    thresholdValue: "90%",
    recipients: "executives@company.com",
    schedule: "Daily at 6:00 PM",
    description: "Compares daily revenue against targets and alerts if below 90%"
  },
  {
    id: "anomaly-detection",
    name: "Revenue Anomaly Detection",
    type: "Trend",
    conditionExpression: "Deviation from 30-day moving average > 2 std dev",
    triggerMeasure: "Daily Revenue",
    thresholdValue: "2 standard deviations",
    recipients: "analytics@company.com, finance@company.com",
    schedule: "Daily at 9:00 AM",
    description: "Detects unusual revenue patterns using statistical analysis"
  },
  {
    id: "yoy-decline",
    name: "YoY Sales Decline Alert",
    type: "Comparison",
    conditionExpression: "(Sum(Sales) - Sum(SalesLY)) / Sum(SalesLY) < -0.1",
    triggerMeasure: "YoY Sales Change %",
    thresholdValue: "-10%",
    recipients: "sales-leadership@company.com",
    schedule: "Weekly on Monday",
    description: "Alerts when sales decline more than 10% compared to previous year"
  },
  {
    id: "customer-churn",
    name: "Customer Churn Risk Alert",
    type: "Complex",
    conditionExpression: "Count(InactiveCustomers30Days) > 50 AND Avg(CustomerScore) < 3",
    triggerMeasure: "Inactive Customer Count",
    thresholdValue: "50",
    recipients: "customer-success@company.com",
    schedule: "Daily at 10:00 AM",
    description: "Multi-condition alert for potential customer churn risk"
  },
  {
    id: "expense-budget",
    name: "Expense Over Budget Alert",
    type: "Threshold",
    conditionExpression: "Sum(Expenses) > Sum(Budget) * 1.1",
    triggerMeasure: "Budget Variance",
    thresholdValue: "110% of budget",
    recipients: "finance@company.com, cfo@company.com",
    schedule: "Weekly on Friday",
    description: "Alerts when expenses exceed 110% of allocated budget"
  },
  {
    id: "data-freshness",
    name: "Data Freshness Alert",
    type: "Data Quality",
    conditionExpression: "Max(LastRefreshDate) < Today() - 1",
    triggerMeasure: "Data Age (Days)",
    thresholdValue: "1 day",
    recipients: "data-team@company.com, it@company.com",
    schedule: "Every 2 hours",
    description: "Monitors data pipeline and alerts if data is stale"
  }
];

const powerAutomateFlowTemplates = [
  {
    name: "Complex Condition Alert Flow",
    trigger: "Scheduled (hourly/daily)",
    actions: ["Get Power BI data", "Evaluate multiple conditions", "Send conditional email", "Post to Teams"],
    useCase: "When you need AND/OR logic across multiple measures"
  },
  {
    name: "Threshold with Teams Notification",
    trigger: "Power BI alert triggered",
    actions: ["Receive alert data", "Format message", "Post to Teams channel", "Update SharePoint list"],
    useCase: "Extend standard alerts to include Teams notifications"
  },
  {
    name: "Custom Email Template Flow",
    trigger: "Power BI alert triggered",
    actions: ["Get alert details", "Fetch additional data", "Format HTML email", "Send via Outlook"],
    useCase: "When standard alert emails don't meet formatting requirements"
  },
  {
    name: "Trend Detection Flow",
    trigger: "Scheduled (hourly)",
    actions: ["Query Power BI dataset", "Calculate moving average", "Compare current vs average", "Alert if threshold breached"],
    useCase: "For detecting trends over multiple time periods"
  },
  {
    name: "Multi-Channel Distribution",
    trigger: "Power BI alert triggered",
    actions: ["Parse alert", "Send email", "Post to Teams", "Update dashboard", "Log to SharePoint"],
    useCase: "Distribute alerts across multiple communication channels"
  }
];

function classifyAlert(alert: QlikAlert): ConversionResult {
  const conditionLower = alert.conditionExpression.toLowerCase();
  let alertType = "Threshold";
  let migrationComplexity: "Low" | "Medium" | "High" = "Low";
  let powerBIApproach = "Dashboard tile alert";
  let powerAutomateRequired = false;
  const configurationSteps: string[] = [];
  const limitations: string[] = [];

  if (conditionLower.includes(" and ") || conditionLower.includes(" or ") || conditionLower.includes("&&") || conditionLower.includes("||")) {
    alertType = "Complex";
    migrationComplexity = "High";
    powerBIApproach = "Power Automate flow with multiple conditions";
    powerAutomateRequired = true;
    configurationSteps.push(
      "1. Create individual DAX measures for each condition",
      "2. Build Power Automate flow with scheduled trigger",
      "3. Add 'Get data' action to query Power BI dataset",
      "4. Configure condition evaluation logic",
      "5. Add notification actions (Email/Teams)"
    );
    limitations.push(
      "Cannot use native Power BI alerts for complex logic",
      "Requires Power Automate premium for some connectors",
      "More complex to maintain than simple alerts"
    );
  } else if (conditionLower.includes("ly") || conditionLower.includes("prior") || conditionLower.includes("yoy") || conditionLower.includes("mom")) {
    alertType = "Comparison";
    migrationComplexity = "Medium";
    powerBIApproach = "Custom DAX comparison measure + Dashboard alert";
    configurationSteps.push(
      "1. Create DAX measure for comparison calculation",
      "2. Add measure to a card or KPI visual on dashboard",
      "3. Pin visual to dashboard",
      "4. Configure data alert on the dashboard tile",
      "5. Set threshold based on comparison result"
    );
    limitations.push(
      "Requires creation of comparison measure in data model",
      "Alert logic limited to simple threshold on the result"
    );
  } else if (conditionLower.includes("deviation") || conditionLower.includes("trend") || conditionLower.includes("average") || conditionLower.includes("consecutive")) {
    alertType = "Trend";
    migrationComplexity = "High";
    powerBIApproach = "Anomaly detection or Power Automate";
    powerAutomateRequired = true;
    configurationSteps.push(
      "1. Evaluate if Power BI Anomaly Detection feature suits the need",
      "2. If not, create rolling average/trend measures in DAX",
      "3. Build Power Automate flow for complex trend logic",
      "4. Configure scheduled checks for pattern detection",
      "5. Set up appropriate notification channels"
    );
    limitations.push(
      "Anomaly detection only available in certain visual types",
      "Complex trends may require custom Power Automate logic",
      "Historical comparison requires careful DAX design"
    );
  } else {
    configurationSteps.push(
      "1. Create or identify the measure in Power BI dataset",
      "2. Add measure to a card, gauge, or KPI visual",
      "3. Pin the visual to a Power BI dashboard",
      "4. Click the ellipsis on the tile and select 'Manage alerts'",
      "5. Configure threshold value and notification frequency",
      "6. Add recipients via alert settings"
    );
    limitations.push(
      "Alerts only work on dashboard tiles (not reports)",
      "Limited to numeric measures",
      "Maximum one alert check per 24 hours"
    );
  }

  const schedLower = alert.schedule.toLowerCase();
  if (schedLower.includes("hour") || schedLower.includes("minute")) {
    if (!powerAutomateRequired) {
      limitations.push("Power BI alerts limited to daily; use Power Automate for higher frequency");
      powerAutomateRequired = true;
      migrationComplexity = migrationComplexity === "Low" ? "Medium" : migrationComplexity;
    }
  }

  const recipientList = alert.recipients.split(",").map(r => r.trim()).filter(Boolean);
  const recipientMapping = recipientList.map(r => ({
    qlikUser: r,
    powerBIUser: r.includes("@") ? r : `${r}@company.onmicrosoft.com`
  }));

  return {
    alertName: alert.name,
    originalCondition: alert.conditionExpression,
    alertType,
    migrationComplexity,
    powerBIApproach,
    configurationSteps,
    limitations,
    powerAutomateRequired,
    recipientMapping
  };
}

export default function AlertMigrationTool() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("converter");
  const [alert, setAlert] = useState<QlikAlert>({
    name: "",
    conditionExpression: "",
    triggerMeasure: "",
    thresholdValue: "",
    recipients: "",
    schedule: ""
  });
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);
  const [isConverting, setIsConverting] = useState(false);
  const [recipientMappings, setRecipientMappings] = useState<RecipientMapping[]>([
    { id: "1", qlikUser: "john.doe@qlik.com", powerBIUser: "john.doe@company.onmicrosoft.com", notificationType: "Email" },
    { id: "2", qlikUser: "jane.smith@qlik.com", powerBIUser: "jane.smith@company.onmicrosoft.com", notificationType: "Email + Teams" },
    { id: "3", qlikUser: "sales-team", powerBIUser: "sales-team@company.onmicrosoft.com", notificationType: "M365 Group" }
  ]);
  const [newMapping, setNewMapping] = useState({ qlikUser: "", powerBIUser: "", notificationType: "Email" });
  const [selectedCategory, setSelectedCategory] = useState("all");

  const filteredRules = useMemo(() => {
    if (selectedCategory === "all") return conversionRulesTable;
    return conversionRulesTable.filter(r => r.category === selectedCategory);
  }, [selectedCategory]);

  const categories = useMemo(() => {
    return ["all", ...Array.from(new Set(conversionRulesTable.map(r => r.category)))];
  }, []);

  const handleConvert = () => {
    if (!alert.name || !alert.conditionExpression) {
      toast({
        title: "Missing required fields",
        description: "Please enter at least alert name and condition expression",
        variant: "destructive"
      });
      return;
    }

    setIsConverting(true);
    setTimeout(() => {
      const result = classifyAlert(alert);
      setConversionResult(result);
      setIsConverting(false);
      toast({
        title: "Alert analyzed",
        description: `Migration complexity: ${result.migrationComplexity}`
      });
    }, 800);
  };

  const loadSampleAlert = (sample: SampleAlert) => {
    setAlert({
      name: sample.name,
      conditionExpression: sample.conditionExpression,
      triggerMeasure: sample.triggerMeasure,
      thresholdValue: sample.thresholdValue,
      recipients: sample.recipients,
      schedule: sample.schedule
    });
    setConversionResult(null);
    toast({
      title: "Sample loaded",
      description: sample.name
    });
  };

  const clearForm = () => {
    setAlert({
      name: "",
      conditionExpression: "",
      triggerMeasure: "",
      thresholdValue: "",
      recipients: "",
      schedule: ""
    });
    setConversionResult(null);
  };

  const addRecipientMapping = () => {
    if (!newMapping.qlikUser || !newMapping.powerBIUser) {
      toast({ title: "Please fill in both user fields", variant: "destructive" });
      return;
    }
    setRecipientMappings([
      ...recipientMappings,
      { ...newMapping, id: crypto.randomUUID() }
    ]);
    setNewMapping({ qlikUser: "", powerBIUser: "", notificationType: "Email" });
    toast({ title: "Recipient mapping added" });
  };

  const removeRecipientMapping = (id: string) => {
    setRecipientMappings(recipientMappings.filter(m => m.id !== id));
    toast({ title: "Mapping removed" });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const exportConfiguration = () => {
    if (!conversionResult) {
      toast({ title: "No conversion result to export", variant: "destructive" });
      return;
    }

    const exportData = {
      originalAlert: alert,
      conversionResult,
      recipientMappings,
      exportDate: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alert-migration-${alert.name.replace(/\s+/g, "-").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    toast({ title: "Configuration exported" });
  };

  const exportAllMappings = () => {
    const exportData = {
      recipientMappings,
      exportDate: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `recipient-mappings-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);

    toast({ title: "Recipient mappings exported" });
  };

  const getComplexityBadge = (complexity: string) => {
    switch (complexity) {
      case "Low":
        return <Badge className="bg-green-600"><CheckCircle2 className="h-3 w-3 mr-1" />Low</Badge>;
      case "Medium":
        return <Badge className="bg-yellow-600"><AlertTriangle className="h-3 w-3 mr-1" />Medium</Badge>;
      case "High":
        return <Badge variant="destructive"><AlertCircle className="h-3 w-3 mr-1" />High</Badge>;
      default:
        return <Badge>{complexity}</Badge>;
    }
  };

  const getAlertTypeIcon = (type: string) => {
    switch (type) {
      case "Threshold": return <Target className="h-4 w-4" />;
      case "Comparison": return <BarChart3 className="h-4 w-4" />;
      case "Trend": return <TrendingUp className="h-4 w-4" />;
      case "Complex": return <Zap className="h-4 w-4" />;
      case "Data Quality": return <Shield className="h-4 w-4" />;
      default: return <Bell className="h-4 w-4" />;
    }
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Bell className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Alert Migration Tool</h1>
          <Badge variant="default" className="bg-orange-600">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik Alerting configurations to Power BI Data Alerts and Power Automate flows
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="converter" data-testid="tab-converter">Alert Converter</TabsTrigger>
          <TabsTrigger value="rules" data-testid="tab-rules">Conversion Rules</TabsTrigger>
          <TabsTrigger value="samples" data-testid="tab-samples">Sample Alerts</TabsTrigger>
          <TabsTrigger value="power-automate" data-testid="tab-power-automate">Power Automate Guide</TabsTrigger>
          <TabsTrigger value="recipients" data-testid="tab-recipients">Recipient Mapping</TabsTrigger>
        </TabsList>

        <TabsContent value="converter" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Qlik Alert Configuration
                </CardTitle>
                <CardDescription>Enter your Qlik alert details for migration analysis</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="alertName">Alert Name *</Label>
                  <Input
                    id="alertName"
                    placeholder="e.g., Sales Below Threshold Alert"
                    value={alert.name}
                    onChange={(e) => setAlert({ ...alert, name: e.target.value })}
                    data-testid="input-alert-name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="conditionExpression">Condition Expression *</Label>
                  <Textarea
                    id="conditionExpression"
                    placeholder="e.g., Sum(Sales) < 50000"
                    value={alert.conditionExpression}
                    onChange={(e) => setAlert({ ...alert, conditionExpression: e.target.value })}
                    className="font-mono text-sm h-20"
                    data-testid="input-condition"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="triggerMeasure">Trigger Measure</Label>
                    <Input
                      id="triggerMeasure"
                      placeholder="e.g., Total Sales"
                      value={alert.triggerMeasure}
                      onChange={(e) => setAlert({ ...alert, triggerMeasure: e.target.value })}
                      data-testid="input-measure"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="thresholdValue">Threshold Value</Label>
                    <Input
                      id="thresholdValue"
                      placeholder="e.g., 50000"
                      value={alert.thresholdValue}
                      onChange={(e) => setAlert({ ...alert, thresholdValue: e.target.value })}
                      data-testid="input-threshold"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="recipients">Recipients (comma-separated)</Label>
                  <Input
                    id="recipients"
                    placeholder="e.g., user1@company.com, user2@company.com"
                    value={alert.recipients}
                    onChange={(e) => setAlert({ ...alert, recipients: e.target.value })}
                    data-testid="input-recipients"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="schedule">Schedule/Frequency</Label>
                  <Input
                    id="schedule"
                    placeholder="e.g., Daily at 8:00 AM"
                    value={alert.schedule}
                    onChange={(e) => setAlert({ ...alert, schedule: e.target.value })}
                    data-testid="input-schedule"
                  />
                </div>

                <div className="flex gap-2 pt-4">
                  <Button
                    onClick={handleConvert}
                    disabled={isConverting || !alert.name || !alert.conditionExpression}
                    className="flex-1"
                    data-testid="btn-convert"
                  >
                    {isConverting ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Analyzing...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-2" />
                        Analyze Alert
                      </>
                    )}
                  </Button>
                  <Button variant="outline" onClick={clearForm} data-testid="btn-clear">
                    Clear
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-5 w-5" />
                  Migration Analysis
                </CardTitle>
                <CardDescription>Power BI migration recommendation and steps</CardDescription>
              </CardHeader>
              <CardContent>
                {conversionResult ? (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {getAlertTypeIcon(conversionResult.alertType)}
                        <span className="font-semibold">{conversionResult.alertName}</span>
                      </div>
                      {getComplexityBadge(conversionResult.migrationComplexity)}
                    </div>

                    <Separator />

                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <Badge variant="outline">{conversionResult.alertType}</Badge>
                        {conversionResult.powerAutomateRequired && (
                          <Badge className="bg-purple-600">
                            <Workflow className="h-3 w-3 mr-1" />
                            Power Automate Required
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        <strong>Approach:</strong> {conversionResult.powerBIApproach}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h4 className="font-medium flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Configuration Steps
                      </h4>
                      <div className="bg-muted p-3 rounded-md">
                        <ol className="text-sm space-y-1">
                          {conversionResult.configurationSteps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    </div>

                    {conversionResult.limitations.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="font-medium flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 text-yellow-600" />
                          Limitations
                        </h4>
                        <div className="bg-yellow-500/10 border border-yellow-500/20 p-3 rounded-md">
                          <ul className="text-sm space-y-1">
                            {conversionResult.limitations.map((limit, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <XCircle className="h-3 w-3 mt-1 text-yellow-600 shrink-0" />
                                {limit}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}

                    {conversionResult.recipientMapping.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="font-medium flex items-center gap-2">
                          <Users className="h-4 w-4" />
                          Recipient Mapping
                        </h4>
                        <div className="bg-muted p-3 rounded-md">
                          <div className="text-sm space-y-1">
                            {conversionResult.recipientMapping.map((mapping, i) => (
                              <div key={i} className="flex items-center gap-2">
                                <span className="text-muted-foreground">{mapping.qlikUser}</span>
                                <ArrowRight className="h-3 w-3" />
                                <span>{mapping.powerBIUser}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex gap-2 pt-2">
                      <Button variant="outline" size="sm" onClick={exportConfiguration} data-testid="btn-export">
                        <Download className="h-4 w-4 mr-2" />
                        Export Config
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => copyToClipboard(JSON.stringify(conversionResult, null, 2))}
                        data-testid="btn-copy"
                      >
                        <Copy className="h-4 w-4 mr-2" />
                        Copy JSON
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="text-center text-muted-foreground py-12">
                    <Bell className="h-12 w-12 mx-auto mb-4 opacity-20" />
                    <p>Enter alert details and click "Analyze Alert" to see migration recommendations</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="rules" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5" />
                    Alert Conversion Rules
                  </CardTitle>
                  <CardDescription>
                    {conversionRulesTable.length} conversion patterns from Qlik Alerting to Power BI
                  </CardDescription>
                </div>
                <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                  <SelectTrigger className="w-48" data-testid="select-category">
                    <SelectValue placeholder="Filter by category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map(cat => (
                      <SelectItem key={cat} value={cat}>
                        {cat === "all" ? "All Categories" : cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Qlik Pattern</TableHead>
                      <TableHead>Power BI Approach</TableHead>
                      <TableHead>Complexity</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Power Automate</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRules.map((rule, idx) => (
                      <TableRow key={idx} data-testid={`row-rule-${idx}`}>
                        <TableCell className="font-mono text-sm">{rule.qlikPattern}</TableCell>
                        <TableCell>{rule.powerBIApproach}</TableCell>
                        <TableCell>{getComplexityBadge(rule.complexity)}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{rule.category}</Badge>
                        </TableCell>
                        <TableCell>
                          {rule.powerAutomateRequired ? (
                            <Badge className="bg-purple-600">Required</Badge>
                          ) : (
                            <Badge variant="secondary">Optional</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground max-w-xs">{rule.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="samples" className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {sampleAlerts.map((sample) => (
              <Card key={sample.id} className="hover-elevate cursor-pointer" onClick={() => loadSampleAlert(sample)} data-testid={`card-sample-${sample.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2">
                    {getAlertTypeIcon(sample.type)}
                    <Badge variant="outline">{sample.type}</Badge>
                  </div>
                  <CardTitle className="text-lg">{sample.name}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground mb-3">{sample.description}</p>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Target className="h-3 w-3 text-muted-foreground" />
                      <span className="font-mono">{sample.thresholdValue}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="h-3 w-3 text-muted-foreground" />
                      <span>{sample.schedule}</span>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" className="w-full mt-4" data-testid={`btn-load-${sample.id}`}>
                    Load Sample
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="power-automate" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lightbulb className="h-5 w-5" />
                  When to Use Power Automate
                </CardTitle>
                <CardDescription>Guidelines for choosing Power Automate over native alerts</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  <div className="flex items-start gap-3 p-3 bg-purple-500/10 rounded-lg">
                    <Zap className="h-5 w-5 text-purple-600 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Complex Conditions</h4>
                      <p className="text-sm text-muted-foreground">
                        When your alert requires AND/OR logic across multiple measures that can't be expressed in a single DAX measure
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 bg-purple-500/10 rounded-lg">
                    <Clock className="h-5 w-5 text-purple-600 mt-0.5" />
                    <div>
                      <h4 className="font-medium">High-Frequency Monitoring</h4>
                      <p className="text-sm text-muted-foreground">
                        Power BI alerts are limited to once per 24 hours. Use Power Automate for hourly or real-time monitoring
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 bg-purple-500/10 rounded-lg">
                    <MessageSquare className="h-5 w-5 text-purple-600 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Teams/Slack Notifications</h4>
                      <p className="text-sm text-muted-foreground">
                        Native alerts only support email. Use Power Automate to post to Teams, Slack, or other channels
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 bg-purple-500/10 rounded-lg">
                    <Mail className="h-5 w-5 text-purple-600 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Custom Email Templates</h4>
                      <p className="text-sm text-muted-foreground">
                        When you need branded HTML emails or detailed formatting beyond standard alert emails
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 bg-purple-500/10 rounded-lg">
                    <TrendingUp className="h-5 w-5 text-purple-600 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Trend Analysis</h4>
                      <p className="text-sm text-muted-foreground">
                        Detecting patterns like "3 consecutive declines" requires custom logic in Power Automate
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Workflow className="h-5 w-5" />
                  Flow Templates
                </CardTitle>
                <CardDescription>Common Power Automate patterns for alert migration</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    {powerAutomateFlowTemplates.map((template, idx) => (
                      <div key={idx} className="p-4 border rounded-lg" data-testid={`template-${idx}`}>
                        <h4 className="font-medium flex items-center gap-2 mb-2">
                          <Workflow className="h-4 w-4 text-purple-600" />
                          {template.name}
                        </h4>
                        <div className="space-y-2 text-sm">
                          <p>
                            <span className="text-muted-foreground">Trigger:</span> {template.trigger}
                          </p>
                          <div>
                            <span className="text-muted-foreground">Actions:</span>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {template.actions.map((action, i) => (
                                <Badge key={i} variant="secondary" className="text-xs">
                                  {action}
                                </Badge>
                              ))}
                            </div>
                          </div>
                          <p className="text-muted-foreground italic">
                            <Info className="h-3 w-3 inline mr-1" />
                            {template.useCase}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Send className="h-5 w-5" />
                Notification Channel Setup
              </CardTitle>
              <CardDescription>Configure Email and Teams notifications in Power Automate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium flex items-center gap-2 mb-3">
                    <Mail className="h-4 w-4" />
                    Email Setup (Outlook Connector)
                  </h4>
                  <ol className="text-sm space-y-2 text-muted-foreground">
                    <li>1. Add "Send an email (V2)" action from Outlook connector</li>
                    <li>2. Configure recipient emails (static or from dynamic content)</li>
                    <li>3. Set subject line with alert details from Power BI</li>
                    <li>4. Build HTML body with threshold values and links</li>
                    <li>5. Add attachments if needed (export Power BI visuals)</li>
                  </ol>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium flex items-center gap-2 mb-3">
                    <MessageSquare className="h-4 w-4" />
                    Teams Setup (Microsoft Teams Connector)
                  </h4>
                  <ol className="text-sm space-y-2 text-muted-foreground">
                    <li>1. Add "Post message in a chat or channel" action</li>
                    <li>2. Select target Team and Channel</li>
                    <li>3. Use Adaptive Cards for rich formatting</li>
                    <li>4. Include action buttons for quick responses</li>
                    <li>5. Add @mentions for urgent alerts</li>
                  </ol>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="recipients" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-5 w-5" />
                    Recipient Mapping
                  </CardTitle>
                  <CardDescription>
                    Map Qlik alert recipients to Power BI / Microsoft 365 users
                  </CardDescription>
                </div>
                <Button variant="outline" onClick={exportAllMappings} data-testid="btn-export-mappings">
                  <Download className="h-4 w-4 mr-2" />
                  Export Mappings
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex gap-4 items-end flex-wrap">
                <div className="flex-1 min-w-[200px]">
                  <Label htmlFor="newQlikUser">Qlik User/Email</Label>
                  <Input
                    id="newQlikUser"
                    placeholder="user@qlik-domain.com"
                    value={newMapping.qlikUser}
                    onChange={(e) => setNewMapping({ ...newMapping, qlikUser: e.target.value })}
                    data-testid="input-new-qlik-user"
                  />
                </div>
                <div className="flex-1 min-w-[200px]">
                  <Label htmlFor="newPowerBIUser">Power BI / M365 User</Label>
                  <Input
                    id="newPowerBIUser"
                    placeholder="user@company.onmicrosoft.com"
                    value={newMapping.powerBIUser}
                    onChange={(e) => setNewMapping({ ...newMapping, powerBIUser: e.target.value })}
                    data-testid="input-new-pbi-user"
                  />
                </div>
                <div className="w-48">
                  <Label htmlFor="notificationType">Notification Type</Label>
                  <Select
                    value={newMapping.notificationType}
                    onValueChange={(v) => setNewMapping({ ...newMapping, notificationType: v })}
                  >
                    <SelectTrigger data-testid="select-notification-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Email">Email</SelectItem>
                      <SelectItem value="Teams">Teams</SelectItem>
                      <SelectItem value="Email + Teams">Email + Teams</SelectItem>
                      <SelectItem value="M365 Group">M365 Group</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={addRecipientMapping} data-testid="btn-add-mapping">
                  <Plus className="h-4 w-4 mr-2" />
                  Add
                </Button>
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Qlik User/Email</TableHead>
                    <TableHead></TableHead>
                    <TableHead>Power BI / M365 User</TableHead>
                    <TableHead>Notification Type</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recipientMappings.map((mapping) => (
                    <TableRow key={mapping.id} data-testid={`row-mapping-${mapping.id}`}>
                      <TableCell className="font-mono text-sm">{mapping.qlikUser}</TableCell>
                      <TableCell>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      </TableCell>
                      <TableCell className="font-mono text-sm">{mapping.powerBIUser}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{mapping.notificationType}</Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeRecipientMapping(mapping.id)}
                          data-testid={`btn-remove-${mapping.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {recipientMappings.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                        No recipient mappings configured. Add your first mapping above.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="h-5 w-5" />
                Recipient Mapping Best Practices
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-medium mb-2">Individual Users</h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Map Qlik email addresses to M365 UPN</li>
                    <li>Ensure users have Power BI Pro licenses for alerts</li>
                    <li>Verify email addresses in Azure AD</li>
                  </ul>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-medium mb-2">Distribution Groups</h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Convert Qlik groups to M365 Groups or DLs</li>
                    <li>M365 Groups allow Teams integration</li>
                    <li>Consider mail-enabled security groups</li>
                  </ul>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-medium mb-2">Power Automate Recipients</h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Can send to any email (not limited to M365)</li>
                    <li>Supports dynamic recipient lists from data</li>
                    <li>Can integrate with external systems</li>
                  </ul>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-medium mb-2">Teams Notifications</h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Post to channels for team-wide visibility</li>
                    <li>Use @mentions for urgent alerts</li>
                    <li>Adaptive Cards for interactive notifications</li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
