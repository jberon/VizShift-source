import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { DataActivatorValidationResult } from "@shared/analytics";
import {
  Zap,
  Activity,
  Bell,
  Box,
  Workflow,
  Settings,
  Play,
  Plus,
  Trash2,
  Copy,
  Download,
  CheckCircle2,
  AlertTriangle,
  Info,
  Target,
  TrendingUp,
  TrendingDown,
  Mail,
  MessageSquare,
  Link,
  BarChart3,
  Clock,
  RefreshCw,
  Shield,
  DollarSign,
  Users,
  FileText,
  Layers,
  Database,
  ArrowRight,
  Send,
  TestTube,
  Sparkles,
  ChevronRight,
  ExternalLink
} from "lucide-react";

interface BusinessObject {
  id: string;
  name: string;
  description: string;
  eventSource: string;
  properties: ObjectProperty[];
  stateTracking: boolean;
}

interface ObjectProperty {
  id: string;
  name: string;
  type: string;
  source: string;
}

interface Trigger {
  id: string;
  name: string;
  objectId: string;
  conditionType: string;
  condition: string;
  threshold: string;
  actionType: string;
  recipients: string;
  enabled: boolean;
  escalationEnabled: boolean;
  escalationMinutes: number;
}

interface IntegrationConnection {
  id: string;
  name: string;
  type: string;
  status: "connected" | "disconnected" | "pending";
  lastSync: string;
}

const reflexConcepts = [
  {
    name: "Reflex",
    icon: Zap,
    description: "A container that holds objects and triggers. Think of it as an alert workspace that monitors data streams and takes action when conditions are met.",
    qlikEquivalent: "Alert Task Configuration"
  },
  {
    name: "Object",
    icon: Box,
    description: "A business entity you want to monitor (e.g., a sales order, customer, or machine). Objects have properties that change over time.",
    qlikEquivalent: "Alert Subject/Entity"
  },
  {
    name: "Trigger",
    icon: Bell,
    description: "A condition that, when met, causes an action. Triggers watch object properties and fire when thresholds are crossed.",
    qlikEquivalent: "Alert Condition + Action"
  },
  {
    name: "Property",
    icon: Layers,
    description: "An attribute of an object that can be monitored (e.g., order value, temperature, status). Properties update from event streams.",
    qlikEquivalent: "Alert Measure/Field"
  }
];

const useCases = [
  {
    scenario: "Sales Performance Monitoring",
    description: "Alert sales managers when daily sales drop below target or when a high-value order is placed.",
    triggers: ["Daily sales < target", "Order value > $10,000"],
    actions: ["Email to manager", "Teams notification"]
  },
  {
    scenario: "Inventory Management",
    description: "Monitor stock levels and trigger reorder alerts when inventory falls below safety stock.",
    triggers: ["Stock level < reorder point", "Days of supply < 7"],
    actions: ["Email to procurement", "Power Automate workflow"]
  },
  {
    scenario: "Customer Churn Prevention",
    description: "Detect customers showing signs of disengagement and alert customer success teams.",
    triggers: ["30 days since last order", "Engagement score drops 20%"],
    actions: ["Teams message to CSM", "Create task in CRM"]
  },
  {
    scenario: "Financial Anomaly Detection",
    description: "Monitor for unusual transaction patterns that may indicate fraud or errors.",
    triggers: ["Transaction > 3 std dev from average", "Multiple transactions in 5 min"],
    actions: ["Email to finance", "Create incident ticket"]
  }
];

const qlikComparison = [
  { feature: "Real-time Alerting", qlik: "Scheduled checks", dataActivator: "Event-driven, real-time", advantage: "dataActivator" },
  { feature: "Alert Conditions", qlik: "Expression-based", dataActivator: "Visual condition builder + expressions", advantage: "dataActivator" },
  { feature: "Action Types", qlik: "Email only", dataActivator: "Email, Teams, Power Automate, custom", advantage: "dataActivator" },
  { feature: "State Tracking", qlik: "No state management", dataActivator: "Object state with history", advantage: "dataActivator" },
  { feature: "Learning Curve", qlik: "Familiar Qlik expressions", dataActivator: "New concepts to learn", advantage: "qlik" },
  { feature: "Integration", qlik: "Qlik ecosystem only", dataActivator: "Microsoft Fabric ecosystem", advantage: "dataActivator" },
  { feature: "Event Streams", qlik: "Limited to data reloads", dataActivator: "Native Eventstream support", advantage: "dataActivator" },
  { feature: "Licensing", qlik: "Included with Enterprise", dataActivator: "Fabric Capacity required", advantage: "neutral" }
];

const conditionTypes = [
  { value: "threshold", label: "Threshold", description: "Value crosses a specific limit" },
  { value: "change", label: "Change Detection", description: "Value changes by a certain amount" },
  { value: "pattern", label: "Pattern", description: "Detect trends or sequences" },
  { value: "absence", label: "Data Absence", description: "Alert when data stops arriving" }
];

const actionTypes = [
  { value: "email", label: "Email", icon: Mail },
  { value: "teams", label: "Microsoft Teams", icon: MessageSquare },
  { value: "powerautomate", label: "Power Automate", icon: Workflow },
  { value: "custom", label: "Custom Action", icon: Zap }
];

const alertTemplates = [
  {
    name: "Threshold Breach Alert",
    description: "Simple threshold monitoring with email notification",
    conditionType: "threshold",
    actionType: "email",
    template: "Alert: {ObjectName} - {PropertyName} has crossed threshold. Current value: {Value}, Threshold: {Threshold}"
  },
  {
    name: "Sales Performance Alert",
    description: "Daily sales monitoring with Teams notification",
    conditionType: "threshold",
    actionType: "teams",
    template: "📊 Sales Alert: {ObjectName} performance update. {PropertyName}: {Value} ({Variance}% from target)"
  },
  {
    name: "Anomaly Detection Alert",
    description: "Statistical anomaly detection with Power Automate",
    conditionType: "pattern",
    actionType: "powerautomate",
    template: "⚠️ Anomaly Detected: {ObjectName} - {PropertyName} showing unusual pattern. Review required."
  },
  {
    name: "Escalation Alert",
    description: "Multi-tier escalation with timed actions",
    conditionType: "threshold",
    actionType: "email",
    template: "🔴 ESCALATED: {ObjectName} alert unresolved for {EscalationMinutes} minutes. Immediate attention required."
  }
];

const integrationTypes = [
  {
    name: "Power BI Report Triggers",
    description: "Create triggers from Power BI report visuals",
    icon: BarChart3,
    status: "available",
    steps: ["Open report in Power BI Service", "Right-click visual", "Select 'Set alert in Data Activator'", "Configure trigger conditions"]
  },
  {
    name: "Eventstream Connections",
    description: "Connect to real-time event streams from Fabric Eventstreams",
    icon: Activity,
    status: "available",
    steps: ["Create Eventstream in Fabric", "Add Data Activator as destination", "Map event properties to objects", "Configure triggers"]
  },
  {
    name: "Power Automate Flows",
    description: "Trigger complex workflows when conditions are met",
    icon: Workflow,
    status: "available",
    steps: ["Create trigger in Data Activator", "Select Power Automate action", "Choose or create flow", "Map trigger data to flow inputs"]
  },
  {
    name: "Teams Notifications",
    description: "Send adaptive card notifications to Teams channels",
    icon: MessageSquare,
    status: "available",
    steps: ["Configure Teams channel", "Create adaptive card template", "Map object properties to card fields", "Set up trigger action"]
  }
];

export default function DataActivatorConfig() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("overview");
  
  const [objects, setObjects] = useState<BusinessObject[]>([
    {
      id: "1",
      name: "Sales Order",
      description: "Monitors individual sales orders and their status",
      eventSource: "Eventstream - Sales",
      properties: [
        { id: "1", name: "OrderValue", type: "Currency", source: "OrderTotal" },
        { id: "2", name: "Status", type: "Text", source: "OrderStatus" },
        { id: "3", name: "CustomerTier", type: "Text", source: "Customer.Tier" }
      ],
      stateTracking: true
    },
    {
      id: "2",
      name: "Inventory Item",
      description: "Tracks stock levels and reorder points",
      eventSource: "Eventstream - Warehouse",
      properties: [
        { id: "1", name: "StockLevel", type: "Number", source: "CurrentStock" },
        { id: "2", name: "ReorderPoint", type: "Number", source: "MinStock" }
      ],
      stateTracking: true
    }
  ]);

  const [newObject, setNewObject] = useState({
    name: "",
    description: "",
    eventSource: "",
    stateTracking: true
  });

  const [newProperty, setNewProperty] = useState({
    name: "",
    type: "Text",
    source: ""
  });

  const [triggers, setTriggers] = useState<Trigger[]>([
    {
      id: "1",
      name: "High Value Order Alert",
      objectId: "1",
      conditionType: "threshold",
      condition: "OrderValue > 10000",
      threshold: "10000",
      actionType: "teams",
      recipients: "sales-managers@company.com",
      enabled: true,
      escalationEnabled: true,
      escalationMinutes: 30
    },
    {
      id: "2",
      name: "Low Stock Alert",
      objectId: "2",
      conditionType: "threshold",
      condition: "StockLevel < ReorderPoint",
      threshold: "ReorderPoint",
      actionType: "email",
      recipients: "procurement@company.com",
      enabled: true,
      escalationEnabled: false,
      escalationMinutes: 0
    }
  ]);

  const [newTrigger, setNewTrigger] = useState({
    name: "",
    objectId: "",
    conditionType: "threshold",
    condition: "",
    threshold: "",
    actionType: "email",
    recipients: "",
    escalationEnabled: false,
    escalationMinutes: 30
  });

  const [connections, setConnections] = useState<IntegrationConnection[]>([
    { id: "1", name: "Sales Eventstream", type: "Eventstream", status: "connected", lastSync: "2 minutes ago" },
    { id: "2", name: "Power BI Sales Dashboard", type: "Power BI", status: "connected", lastSync: "5 minutes ago" },
    { id: "3", name: "Teams - Sales Alerts", type: "Teams", status: "connected", lastSync: "1 minute ago" },
    { id: "4", name: "Power Automate - Order Processing", type: "Power Automate", status: "pending", lastSync: "Never" }
  ]);

  const validateMutation = useMutation<DataActivatorValidationResult>({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/data-activator", {
        objects: objects.map((o) => ({
          id: o.id,
          name: o.name,
          eventSource: o.eventSource,
          properties: o.properties,
          stateTracking: o.stateTracking,
        })),
        triggers,
        connections: connections.map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          status: c.status,
        })),
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: `Validation complete — ${data.readinessLevel.toUpperCase()}`,
        description: `Score ${data.validationScore}/100. ${data.recommendations.length} recommendations.`,
      });
    },
    onError: () => {
      toast({ title: "Validation failed", variant: "destructive" });
    },
  });
  const validation = validateMutation.data;

  const addObject = () => {
    if (!newObject.name) {
      toast({ title: "Object name is required", variant: "destructive" });
      return;
    }
    const obj: BusinessObject = {
      id: crypto.randomUUID(),
      name: newObject.name,
      description: newObject.description,
      eventSource: newObject.eventSource,
      properties: [],
      stateTracking: newObject.stateTracking
    };
    setObjects([...objects, obj]);
    setNewObject({ name: "", description: "", eventSource: "", stateTracking: true });
    toast({ title: "Object created", description: obj.name });
  };

  const removeObject = (id: string) => {
    setObjects(objects.filter(o => o.id !== id));
    toast({ title: "Object removed" });
  };

  const addTrigger = () => {
    if (!newTrigger.name || !newTrigger.objectId) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    const trigger: Trigger = {
      id: crypto.randomUUID(),
      name: newTrigger.name,
      objectId: newTrigger.objectId,
      conditionType: newTrigger.conditionType,
      condition: newTrigger.condition,
      threshold: newTrigger.threshold,
      actionType: newTrigger.actionType,
      recipients: newTrigger.recipients,
      enabled: true,
      escalationEnabled: newTrigger.escalationEnabled,
      escalationMinutes: newTrigger.escalationMinutes
    };
    setTriggers([...triggers, trigger]);
    setNewTrigger({
      name: "",
      objectId: "",
      conditionType: "threshold",
      condition: "",
      threshold: "",
      actionType: "email",
      recipients: "",
      escalationEnabled: false,
      escalationMinutes: 30
    });
    toast({ title: "Trigger created", description: trigger.name });
  };

  const removeTrigger = (id: string) => {
    setTriggers(triggers.filter(t => t.id !== id));
    toast({ title: "Trigger removed" });
  };

  const toggleTrigger = (id: string) => {
    setTriggers(triggers.map(t => t.id === id ? { ...t, enabled: !t.enabled } : t));
    toast({ title: "Trigger status updated" });
  };

  const testTrigger = (trigger: Trigger) => {
    toast({ 
      title: "Testing trigger...", 
      description: `Sending test notification for "${trigger.name}"` 
    });
    setTimeout(() => {
      toast({ title: "Test completed", description: "Notification sent successfully" });
    }, 1500);
  };

  const copyConfiguration = (config: object) => {
    navigator.clipboard.writeText(JSON.stringify(config, null, 2));
    toast({ title: "Configuration copied to clipboard" });
  };

  const exportConfiguration = () => {
    const exportData = {
      objects,
      triggers,
      connections,
      exportDate: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `data-activator-config-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Configuration exported" });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "connected":
        return <Badge className="bg-green-600"><CheckCircle2 className="h-3 w-3 mr-1" />Connected</Badge>;
      case "disconnected":
        return <Badge variant="destructive"><AlertTriangle className="h-3 w-3 mr-1" />Disconnected</Badge>;
      case "pending":
        return <Badge className="bg-yellow-600"><Clock className="h-3 w-3 mr-1" />Pending</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Zap className="h-8 w-8 text-orange-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Data Activator Configuration</h1>
          <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/20">Microsoft Fabric</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Configure real-time alerting and actions with Microsoft Fabric Data Activator
        </p>
      </div>

      <Card className="mb-6" data-testid="card-validation">
        <CardHeader>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <CardTitle className="text-lg flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                Configuration Validation
              </CardTitle>
              <CardDescription>
                Run the deterministic backend validator (POST /api/analytics/data-activator)
                against your current objects, triggers, and connections.
              </CardDescription>
            </div>
            <Button
              onClick={() => validateMutation.mutate()}
              disabled={validateMutation.isPending}
              data-testid="btn-validate-config"
            >
              {validateMutation.isPending ? "Validating…" : "Validate Configuration"}
            </Button>
          </div>
        </CardHeader>
        {validation && (
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-4">
              <div data-testid="stat-validation-score">
                <div className="text-2xl font-semibold">{validation.validationScore}</div>
                <div className="text-xs text-muted-foreground">Score / 100</div>
              </div>
              <div data-testid="stat-readiness-level">
                <div className="text-2xl font-semibold capitalize">
                  {validation.readinessLevel.replace("-", " ")}
                </div>
                <div className="text-xs text-muted-foreground">Readiness</div>
              </div>
              <div data-testid="stat-enabled-triggers">
                <div className="text-2xl font-semibold">
                  {validation.enabledTriggers}/{validation.totalTriggers}
                </div>
                <div className="text-xs text-muted-foreground">Enabled triggers</div>
              </div>
              <div data-testid="stat-disconnected">
                <div className="text-2xl font-semibold text-orange-600">
                  {validation.disconnectedConnections}
                </div>
                <div className="text-xs text-muted-foreground">Disconnected</div>
              </div>
            </div>
            {validation.orphanTriggers.length +
              validation.invalidThresholds.length +
              validation.missingRecipients.length +
              validation.escalationGaps.length +
              validation.unusedObjects.length >
              0 && (
              <div className="grid gap-3 md:grid-cols-2" data-testid="list-validation-issues">
                {validation.orphanTriggers.length > 0 && (
                  <div className="text-sm">
                    <strong className="text-red-600">Orphan triggers:</strong>{" "}
                    {validation.orphanTriggers.map((t) => t.name).join(", ")}
                  </div>
                )}
                {validation.invalidThresholds.length > 0 && (
                  <div className="text-sm">
                    <strong className="text-red-600">Invalid thresholds:</strong>{" "}
                    {validation.invalidThresholds.map((t) => t.name).join(", ")}
                  </div>
                )}
                {validation.missingRecipients.length > 0 && (
                  <div className="text-sm">
                    <strong className="text-yellow-600">Missing recipients:</strong>{" "}
                    {validation.missingRecipients.map((t) => t.name).join(", ")}
                  </div>
                )}
                {validation.escalationGaps.length > 0 && (
                  <div className="text-sm">
                    <strong className="text-yellow-600">Escalation gaps:</strong>{" "}
                    {validation.escalationGaps.map((t) => t.name).join(", ")}
                  </div>
                )}
                {validation.unusedObjects.length > 0 && (
                  <div className="text-sm">
                    <strong className="text-muted-foreground">Unused objects:</strong>{" "}
                    {validation.unusedObjects.map((t) => t.name).join(", ")}
                  </div>
                )}
              </div>
            )}
            {validation.recommendations.length > 0 && (
              <div data-testid="list-recommendations">
                <div className="text-sm font-semibold mb-1">Recommendations</div>
                <ul className="list-disc list-inside text-sm space-y-1">
                  {validation.recommendations.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        )}
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="objects" data-testid="tab-objects">Object Configuration</TabsTrigger>
          <TabsTrigger value="triggers" data-testid="tab-triggers">Trigger Builder</TabsTrigger>
          <TabsTrigger value="integrations" data-testid="tab-integrations">Integration</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-orange-500" />
                  What is Data Activator?
                </CardTitle>
                <CardDescription>Real-time alerting for Microsoft Fabric</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Data Activator is a no-code experience in Microsoft Fabric that enables you to take automated 
                  actions when patterns or conditions are detected in changing data. It monitors data streams 
                  and triggers actions automatically, helping you respond to important events in real-time.
                </p>
                <div className="bg-orange-500/10 border border-orange-500/20 rounded-md p-4">
                  <h4 className="font-medium flex items-center gap-2 text-orange-600 dark:text-orange-400">
                    <Info className="h-4 w-4" />
                    Key Benefits
                  </h4>
                  <ul className="mt-2 space-y-1 text-sm">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3 w-3 text-green-600" />
                      Real-time event-driven alerting
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3 w-3 text-green-600" />
                      No-code visual trigger builder
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3 w-3 text-green-600" />
                      Native integration with Power BI and Eventstreams
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3 w-3 text-green-600" />
                      Object state tracking over time
                    </li>
                  </ul>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-5 w-5" />
                  Licensing Requirements
                </CardTitle>
                <CardDescription>What you need to use Data Activator</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  <div className="flex items-start gap-3 p-3 bg-muted rounded-md">
                    <Shield className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Fabric Capacity Required</h4>
                      <p className="text-sm text-muted-foreground">F2 or higher, or Power BI Premium capacity</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 bg-muted rounded-md">
                    <Users className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">User Licensing</h4>
                      <p className="text-sm text-muted-foreground">Power BI Pro or Premium Per User for creators</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 bg-muted rounded-md">
                    <Activity className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Consumption Model</h4>
                      <p className="text-sm text-muted-foreground">CU consumption based on trigger evaluations</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Box className="h-5 w-5" />
                Reflex Concepts
              </CardTitle>
              <CardDescription>Understanding the core concepts of Data Activator</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {reflexConcepts.map((concept) => (
                  <div key={concept.name} className="p-4 border rounded-md space-y-2" data-testid={`concept-${concept.name.toLowerCase()}`}>
                    <div className="flex items-center gap-2">
                      <concept.icon className="h-5 w-5 text-orange-500" />
                      <h4 className="font-medium">{concept.name}</h4>
                    </div>
                    <p className="text-sm text-muted-foreground">{concept.description}</p>
                    <div className="flex items-center gap-2 text-xs">
                      <Badge variant="outline" className="text-xs">Qlik Equivalent</Badge>
                      <span className="text-muted-foreground">{concept.qlikEquivalent}</span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                Comparison: Qlik Alerting vs Data Activator
              </CardTitle>
              <CardDescription>Understanding the differences for migration planning</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Feature</TableHead>
                      <TableHead>Qlik Alerting</TableHead>
                      <TableHead>Data Activator</TableHead>
                      <TableHead>Advantage</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {qlikComparison.map((row, idx) => (
                      <TableRow key={idx} data-testid={`row-comparison-${idx}`}>
                        <TableCell className="font-medium">{row.feature}</TableCell>
                        <TableCell>{row.qlik}</TableCell>
                        <TableCell>{row.dataActivator}</TableCell>
                        <TableCell>
                          {row.advantage === "dataActivator" && (
                            <Badge className="bg-orange-500/10 text-orange-500">Data Activator</Badge>
                          )}
                          {row.advantage === "qlik" && (
                            <Badge className="bg-green-500/10 text-green-500">Qlik</Badge>
                          )}
                          {row.advantage === "neutral" && (
                            <Badge variant="outline">Neutral</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5" />
                Use Cases & Scenarios
              </CardTitle>
              <CardDescription>Common real-time alerting scenarios</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {useCases.map((useCase, idx) => (
                  <div key={idx} className="p-4 border rounded-md space-y-3" data-testid={`usecase-${idx}`}>
                    <h4 className="font-medium">{useCase.scenario}</h4>
                    <p className="text-sm text-muted-foreground">{useCase.description}</p>
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Triggers:</span>
                        {useCase.triggers.map((t, i) => (
                          <Badge key={i} variant="outline" className="text-xs">{t}</Badge>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Actions:</span>
                        {useCase.actions.map((a, i) => (
                          <Badge key={i} className="bg-orange-500/10 text-orange-500 text-xs">{a}</Badge>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="objects" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Plus className="h-5 w-5" />
                  Create Business Object
                </CardTitle>
                <CardDescription>Define a new business entity to monitor</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="objectName">Object Name *</Label>
                  <Input
                    id="objectName"
                    placeholder="e.g., Sales Order, Customer, Product"
                    value={newObject.name}
                    onChange={(e) => setNewObject({ ...newObject, name: e.target.value })}
                    data-testid="input-object-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="objectDescription">Description</Label>
                  <Textarea
                    id="objectDescription"
                    placeholder="Describe what this object represents..."
                    value={newObject.description}
                    onChange={(e) => setNewObject({ ...newObject, description: e.target.value })}
                    data-testid="input-object-description"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="eventSource">Event Source</Label>
                  <Select value={newObject.eventSource} onValueChange={(v) => setNewObject({ ...newObject, eventSource: v })}>
                    <SelectTrigger data-testid="select-event-source">
                      <SelectValue placeholder="Select event source" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="eventstream-sales">Eventstream - Sales</SelectItem>
                      <SelectItem value="eventstream-warehouse">Eventstream - Warehouse</SelectItem>
                      <SelectItem value="eventstream-customer">Eventstream - Customer</SelectItem>
                      <SelectItem value="powerbi-dataset">Power BI Dataset</SelectItem>
                      <SelectItem value="custom">Custom Connection</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="stateTracking">State Tracking</Label>
                    <p className="text-xs text-muted-foreground">Track object state changes over time</p>
                  </div>
                  <Switch
                    id="stateTracking"
                    checked={newObject.stateTracking}
                    onCheckedChange={(checked) => setNewObject({ ...newObject, stateTracking: checked })}
                    data-testid="switch-state-tracking"
                  />
                </div>
                <Button onClick={addObject} className="w-full" data-testid="btn-create-object">
                  <Plus className="h-4 w-4 mr-2" />
                  Create Object
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-5 w-5" />
                  Add Properties
                </CardTitle>
                <CardDescription>Define properties for your objects</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="propertyName">Property Name</Label>
                  <Input
                    id="propertyName"
                    placeholder="e.g., OrderValue, Status"
                    value={newProperty.name}
                    onChange={(e) => setNewProperty({ ...newProperty, name: e.target.value })}
                    data-testid="input-property-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="propertyType">Property Type</Label>
                  <Select value={newProperty.type} onValueChange={(v) => setNewProperty({ ...newProperty, type: v })}>
                    <SelectTrigger data-testid="select-property-type">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Text">Text</SelectItem>
                      <SelectItem value="Number">Number</SelectItem>
                      <SelectItem value="Currency">Currency</SelectItem>
                      <SelectItem value="DateTime">Date/Time</SelectItem>
                      <SelectItem value="Boolean">Boolean</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="propertySource">Source Field</Label>
                  <Input
                    id="propertySource"
                    placeholder="e.g., OrderTotal, Customer.Status"
                    value={newProperty.source}
                    onChange={(e) => setNewProperty({ ...newProperty, source: e.target.value })}
                    data-testid="input-property-source"
                  />
                </div>
                <div className="p-3 bg-muted rounded-md">
                  <p className="text-xs text-muted-foreground">
                    <Info className="h-3 w-3 inline mr-1" />
                    Select an object from the list below, then add properties to it.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Database className="h-5 w-5" />
                    Configured Objects
                  </CardTitle>
                  <CardDescription>{objects.length} business objects defined</CardDescription>
                </div>
                <Button variant="outline" size="sm" onClick={() => copyConfiguration(objects)} data-testid="btn-copy-objects">
                  <Copy className="h-4 w-4 mr-2" />
                  Copy Config
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <div className="space-y-4">
                  {objects.map((obj) => (
                    <div key={obj.id} className="p-4 border rounded-md space-y-3" data-testid={`object-${obj.id}`}>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Box className="h-5 w-5 text-orange-500" />
                          <h4 className="font-medium">{obj.name}</h4>
                          {obj.stateTracking && (
                            <Badge variant="outline" className="text-xs">
                              <Activity className="h-3 w-3 mr-1" />
                              State Tracking
                            </Badge>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeObject(obj.id)}
                          data-testid={`btn-remove-object-${obj.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                      <p className="text-sm text-muted-foreground">{obj.description}</p>
                      <div className="flex items-center gap-2 text-sm">
                        <Link className="h-4 w-4 text-muted-foreground" />
                        <span className="text-muted-foreground">Source:</span>
                        <Badge variant="outline">{obj.eventSource}</Badge>
                      </div>
                      {obj.properties.length > 0 && (
                        <div className="mt-3 pt-3 border-t">
                          <h5 className="text-sm font-medium mb-2">Properties ({obj.properties.length})</h5>
                          <div className="flex flex-wrap gap-2">
                            {obj.properties.map((prop) => (
                              <Badge key={prop.id} variant="secondary" className="text-xs">
                                {prop.name} ({prop.type})
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {objects.length === 0 && (
                    <div className="text-center py-12 text-muted-foreground">
                      <Box className="h-12 w-12 mx-auto mb-4 opacity-20" />
                      <p>No objects configured yet. Create your first business object above.</p>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="triggers" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bell className="h-5 w-5" />
                  Create Trigger
                </CardTitle>
                <CardDescription>Define conditions and actions for alerts</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="triggerName">Trigger Name *</Label>
                  <Input
                    id="triggerName"
                    placeholder="e.g., High Value Order Alert"
                    value={newTrigger.name}
                    onChange={(e) => setNewTrigger({ ...newTrigger, name: e.target.value })}
                    data-testid="input-trigger-name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="triggerObject">Target Object *</Label>
                  <Select value={newTrigger.objectId} onValueChange={(v) => setNewTrigger({ ...newTrigger, objectId: v })}>
                    <SelectTrigger data-testid="select-trigger-object">
                      <SelectValue placeholder="Select object to monitor" />
                    </SelectTrigger>
                    <SelectContent>
                      {objects.map((obj) => (
                        <SelectItem key={obj.id} value={obj.id}>{obj.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="conditionType">Condition Type</Label>
                  <Select value={newTrigger.conditionType} onValueChange={(v) => setNewTrigger({ ...newTrigger, conditionType: v })}>
                    <SelectTrigger data-testid="select-condition-type">
                      <SelectValue placeholder="Select condition type" />
                    </SelectTrigger>
                    <SelectContent>
                      {conditionTypes.map((ct) => (
                        <SelectItem key={ct.value} value={ct.value}>
                          <div className="flex flex-col">
                            <span>{ct.label}</span>
                            <span className="text-xs text-muted-foreground">{ct.description}</span>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="condition">Condition Expression</Label>
                    <Input
                      id="condition"
                      placeholder="e.g., Value > 10000"
                      value={newTrigger.condition}
                      onChange={(e) => setNewTrigger({ ...newTrigger, condition: e.target.value })}
                      data-testid="input-condition"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="threshold">Threshold Value</Label>
                    <Input
                      id="threshold"
                      placeholder="e.g., 10000"
                      value={newTrigger.threshold}
                      onChange={(e) => setNewTrigger({ ...newTrigger, threshold: e.target.value })}
                      data-testid="input-threshold"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="actionType">Action Type</Label>
                  <Select value={newTrigger.actionType} onValueChange={(v) => setNewTrigger({ ...newTrigger, actionType: v })}>
                    <SelectTrigger data-testid="select-action-type">
                      <SelectValue placeholder="Select action" />
                    </SelectTrigger>
                    <SelectContent>
                      {actionTypes.map((at) => (
                        <SelectItem key={at.value} value={at.value}>
                          <div className="flex items-center gap-2">
                            <at.icon className="h-4 w-4" />
                            <span>{at.label}</span>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="recipients">Recipients</Label>
                  <Input
                    id="recipients"
                    placeholder="email@company.com or Teams channel"
                    value={newTrigger.recipients}
                    onChange={(e) => setNewTrigger({ ...newTrigger, recipients: e.target.value })}
                    data-testid="input-recipients"
                  />
                </div>

                <Separator />

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="escalation">Enable Escalation</Label>
                      <p className="text-xs text-muted-foreground">Escalate if alert is not acknowledged</p>
                    </div>
                    <Switch
                      id="escalation"
                      checked={newTrigger.escalationEnabled}
                      onCheckedChange={(checked) => setNewTrigger({ ...newTrigger, escalationEnabled: checked })}
                      data-testid="switch-escalation"
                    />
                  </div>
                  {newTrigger.escalationEnabled && (
                    <div className="space-y-2">
                      <Label htmlFor="escalationMinutes">Escalation Time (minutes)</Label>
                      <Input
                        id="escalationMinutes"
                        type="number"
                        value={newTrigger.escalationMinutes}
                        onChange={(e) => setNewTrigger({ ...newTrigger, escalationMinutes: parseInt(e.target.value) || 30 })}
                        data-testid="input-escalation-minutes"
                      />
                    </div>
                  )}
                </div>

                <Button onClick={addTrigger} className="w-full" data-testid="btn-create-trigger">
                  <Plus className="h-4 w-4 mr-2" />
                  Create Trigger
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Alert Templates
                </CardTitle>
                <CardDescription>Pre-configured trigger templates</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-3">
                    {alertTemplates.map((template, idx) => (
                      <div key={idx} className="p-3 border rounded-md space-y-2" data-testid={`template-${idx}`}>
                        <div className="flex items-center justify-between">
                          <h4 className="font-medium text-sm">{template.name}</h4>
                          <div className="flex gap-1">
                            <Badge variant="outline" className="text-xs">{template.conditionType}</Badge>
                            <Badge className="bg-orange-500/10 text-orange-500 text-xs">{template.actionType}</Badge>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground">{template.description}</p>
                        <div className="bg-muted p-2 rounded text-xs font-mono">
                          {template.template}
                        </div>
                        <Button variant="outline" size="sm" className="w-full" data-testid={`btn-use-template-${idx}`}>
                          <Copy className="h-3 w-3 mr-2" />
                          Use Template
                        </Button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Bell className="h-5 w-5" />
                    Configured Triggers
                  </CardTitle>
                  <CardDescription>{triggers.length} triggers defined</CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => copyConfiguration(triggers)} data-testid="btn-copy-triggers">
                    <Copy className="h-4 w-4 mr-2" />
                    Copy Config
                  </Button>
                  <Button variant="outline" size="sm" onClick={exportConfiguration} data-testid="btn-export-config">
                    <Download className="h-4 w-4 mr-2" />
                    Export All
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Trigger Name</TableHead>
                      <TableHead>Object</TableHead>
                      <TableHead>Condition</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead>Escalation</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {triggers.map((trigger) => {
                      const obj = objects.find(o => o.id === trigger.objectId);
                      return (
                        <TableRow key={trigger.id} data-testid={`trigger-row-${trigger.id}`}>
                          <TableCell className="font-medium">{trigger.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{obj?.name || "Unknown"}</Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs">{trigger.condition}</TableCell>
                          <TableCell>
                            <Badge className="bg-orange-500/10 text-orange-500">
                              {actionTypes.find(a => a.value === trigger.actionType)?.label}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {trigger.escalationEnabled ? (
                              <Badge variant="outline">
                                <Clock className="h-3 w-3 mr-1" />
                                {trigger.escalationMinutes}m
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground text-xs">None</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={trigger.enabled}
                              onCheckedChange={() => toggleTrigger(trigger.id)}
                              data-testid={`switch-trigger-${trigger.id}`}
                            />
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => testTrigger(trigger)}
                                data-testid={`btn-test-trigger-${trigger.id}`}
                              >
                                <TestTube className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => removeTrigger(trigger.id)}
                                data-testid={`btn-remove-trigger-${trigger.id}`}
                              >
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {triggers.length === 0 && (
                  <div className="text-center py-12 text-muted-foreground">
                    <Bell className="h-12 w-12 mx-auto mb-4 opacity-20" />
                    <p>No triggers configured yet. Create your first trigger above.</p>
                  </div>
                )}
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="integrations" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {integrationTypes.map((integration, idx) => (
              <Card key={idx} data-testid={`integration-card-${idx}`}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <integration.icon className="h-5 w-5 text-orange-500" />
                    {integration.name}
                  </CardTitle>
                  <CardDescription>{integration.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <h4 className="text-sm font-medium">Setup Steps:</h4>
                    <ol className="space-y-1">
                      {integration.steps.map((step, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-orange-500 text-xs font-medium">
                            {i + 1}
                          </span>
                          <span className="text-muted-foreground">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <Button variant="outline" className="w-full" data-testid={`btn-configure-integration-${idx}`}>
                    <Settings className="h-4 w-4 mr-2" />
                    Configure
                    <ChevronRight className="h-4 w-4 ml-auto" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Link className="h-5 w-5" />
                Active Connections
              </CardTitle>
              <CardDescription>Manage your integration connections</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Connection Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last Sync</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connections.map((conn) => (
                    <TableRow key={conn.id} data-testid={`connection-row-${conn.id}`}>
                      <TableCell className="font-medium">{conn.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{conn.type}</Badge>
                      </TableCell>
                      <TableCell>{getStatusBadge(conn.status)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">{conn.lastSync}</TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" data-testid={`btn-refresh-connection-${conn.id}`}>
                            <RefreshCw className="h-4 w-4" />
                          </Button>
                          <Button variant="ghost" size="icon" data-testid={`btn-settings-connection-${conn.id}`}>
                            <Settings className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ExternalLink className="h-5 w-5" />
                Quick Links
              </CardTitle>
              <CardDescription>Helpful resources for Data Activator</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Button variant="outline" className="justify-start h-auto p-4" data-testid="btn-link-docs">
                  <div className="flex items-start gap-3">
                    <FileText className="h-5 w-5 text-orange-500 shrink-0" />
                    <div className="text-left">
                      <div className="font-medium">Documentation</div>
                      <div className="text-xs text-muted-foreground">Microsoft Learn guides</div>
                    </div>
                  </div>
                </Button>
                <Button variant="outline" className="justify-start h-auto p-4" data-testid="btn-link-fabric">
                  <div className="flex items-start gap-3">
                    <Zap className="h-5 w-5 text-orange-500 shrink-0" />
                    <div className="text-left">
                      <div className="font-medium">Fabric Portal</div>
                      <div className="text-xs text-muted-foreground">Open Data Activator</div>
                    </div>
                  </div>
                </Button>
                <Button variant="outline" className="justify-start h-auto p-4" data-testid="btn-link-community">
                  <div className="flex items-start gap-3">
                    <Users className="h-5 w-5 text-orange-500 shrink-0" />
                    <div className="text-left">
                      <div className="font-medium">Community</div>
                      <div className="text-xs text-muted-foreground">Fabric Community Forum</div>
                    </div>
                  </div>
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
