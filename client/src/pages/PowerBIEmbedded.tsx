import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { 
  Code2,
  Server,
  Users,
  DollarSign,
  Shield,
  Zap,
  CheckCircle,
  XCircle,
  ArrowRight,
  Copy,
  Clock,
  Lock,
  Key,
  UserCheck,
  Building2,
  Smartphone,
  Activity,
  Eye,
  Layers,
  Database,
  RefreshCw,
  AlertTriangle,
  Info,
  Gauge
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface CapacityConfig {
  concurrentUsers: number;
  reportsRendered: number;
  avgRenderTime: number;
  peakHoursPerDay: number;
  autoPauseEnabled: boolean;
  autoPauseHours: number;
}

interface SKUInfo {
  sku: string;
  type: "A-SKU" | "EM-SKU";
  vCores: number;
  memory: string;
  costPerHour: number;
  costPerMonth: number;
  maxConcurrentUsers: number;
  autoPause: boolean;
  description: string;
}

const skuData: SKUInfo[] = [
  { sku: "A1", type: "A-SKU", vCores: 1, memory: "3 GB", costPerHour: 1.0, costPerMonth: 730, maxConcurrentUsers: 5, autoPause: true, description: "Development & testing" },
  { sku: "A2", type: "A-SKU", vCores: 2, memory: "5 GB", costPerHour: 2.0, costPerMonth: 1460, maxConcurrentUsers: 10, autoPause: true, description: "Small workloads" },
  { sku: "A3", type: "A-SKU", vCores: 4, memory: "10 GB", costPerHour: 4.0, costPerMonth: 2920, maxConcurrentUsers: 25, autoPause: true, description: "Medium workloads" },
  { sku: "A4", type: "A-SKU", vCores: 8, memory: "25 GB", costPerHour: 8.0, costPerMonth: 5840, maxConcurrentUsers: 50, autoPause: true, description: "Large workloads" },
  { sku: "A5", type: "A-SKU", vCores: 16, memory: "50 GB", costPerHour: 16.0, costPerMonth: 11680, maxConcurrentUsers: 100, autoPause: true, description: "Enterprise workloads" },
  { sku: "A6", type: "A-SKU", vCores: 32, memory: "100 GB", costPerHour: 32.0, costPerMonth: 23360, maxConcurrentUsers: 200, autoPause: true, description: "Large enterprise" },
  { sku: "EM1", type: "EM-SKU", vCores: 1, memory: "3 GB", costPerHour: 0, costPerMonth: 675, maxConcurrentUsers: 5, autoPause: false, description: "Small fixed capacity" },
  { sku: "EM2", type: "EM-SKU", vCores: 2, memory: "5 GB", costPerHour: 0, costPerMonth: 1350, maxConcurrentUsers: 10, autoPause: false, description: "Medium fixed capacity" },
  { sku: "EM3", type: "EM-SKU", vCores: 4, memory: "10 GB", costPerHour: 0, costPerMonth: 2700, maxConcurrentUsers: 25, autoPause: false, description: "Large fixed capacity" },
];

const embeddingModes = [
  {
    mode: "App Owns Data",
    description: "Application authenticates on behalf of users. Users don't need Power BI accounts.",
    bestFor: ["External customer-facing apps", "SaaS products", "Public portals", "B2C scenarios"],
    authFlow: "Service Principal / Master User",
    tokenType: "Embed Token",
    pros: ["No user licenses required", "Full control over user experience", "Works for anonymous users"],
    cons: ["Requires capacity license", "More complex security setup", "Token management needed"],
  },
  {
    mode: "User Owns Data",
    description: "Users authenticate with their own Azure AD credentials. Users need Power BI Pro licenses.",
    bestFor: ["Internal applications", "Enterprise portals", "B2B scenarios", "Authenticated intranets"],
    authFlow: "Azure AD OAuth 2.0",
    tokenType: "Azure AD Token",
    pros: ["Simpler setup", "Native RLS support", "No token management", "Uses existing licenses"],
    cons: ["Users need Pro/PPU licenses", "Limited to Azure AD users", "Less control over UX"],
  },
];

const rlsPatterns = [
  {
    pattern: "Static RLS",
    description: "Roles and rules defined in Power BI Desktop",
    useCase: "Fixed security requirements",
    complexity: "Low",
    example: "[Region] = \"North America\"",
  },
  {
    pattern: "Dynamic RLS",
    description: "Rules based on USERNAME() or USERPRINCIPALNAME()",
    useCase: "User-specific data access",
    complexity: "Medium",
    example: "[SalesPersonEmail] = USERPRINCIPALNAME()",
  },
  {
    pattern: "Custom Data Identity",
    description: "Pass custom values through effective identity",
    useCase: "Multi-tenant applications",
    complexity: "High",
    example: "[TenantId] = VALUE(CUSTOMDATA())",
  },
];

const performanceTips = [
  {
    category: "Rendering",
    tips: [
      "Use phased embedding to show loading state quickly",
      "Lazy load reports not immediately visible",
      "Set appropriate container dimensions before embedding",
      "Use the 'rendered' event to track actual render completion",
    ],
  },
  {
    category: "Caching",
    tips: [
      "Enable query caching on semantic models",
      "Pre-load commonly accessed reports",
      "Cache embed tokens with appropriate expiration",
      "Use browser caching for static assets",
    ],
  },
  {
    category: "Mobile",
    tips: [
      "Design reports with mobile layout view",
      "Use responsive report design",
      "Minimize visual count per page",
      "Test on actual mobile devices",
    ],
  },
  {
    category: "Monitoring",
    tips: [
      "Track embed token generation metrics",
      "Monitor capacity utilization in Azure",
      "Set up alerts for capacity throttling",
      "Use Application Insights for custom telemetry",
    ],
  },
];

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export default function PowerBIEmbedded() {
  const { isDemoMode } = useDemoMode();
  
  const [capacityConfig, setCapacityConfig] = useState<CapacityConfig>({
    concurrentUsers: 25,
    reportsRendered: 100,
    avgRenderTime: 5,
    peakHoursPerDay: 8,
    autoPauseEnabled: true,
    autoPauseHours: 16,
  });

  const [selectedEmbedMode, setSelectedEmbedMode] = useState<string>("app-owns-data");
  const [selectedRlsPattern, setSelectedRlsPattern] = useState<string>("dynamic");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const recommendedSku = skuData.find(s => s.maxConcurrentUsers >= capacityConfig.concurrentUsers) || skuData[skuData.length - 1];
  
  const calculateMonthlyCost = () => {
    if (!capacityConfig.autoPauseEnabled) {
      return recommendedSku.costPerMonth;
    }
    const activeHours = capacityConfig.peakHoursPerDay * 30;
    return recommendedSku.costPerHour * activeHours;
  };

  const copyToClipboard = (code: string, id: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(id);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const appOwnsDataCode = `// App Owns Data - JavaScript/React Example
import { models, service } from 'powerbi-client';
import { PowerBIEmbed } from 'powerbi-client-react';

// Get embed token from your backend
const getEmbedToken = async () => {
  const response = await fetch('/api/embed-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reportId: 'your-report-id' })
  });
  return response.json();
};

function EmbeddedReport() {
  const [embedConfig, setEmbedConfig] = useState(null);

  useEffect(() => {
    const loadConfig = async () => {
      const { token, embedUrl, reportId } = await getEmbedToken();
      setEmbedConfig({
        type: 'report',
        id: reportId,
        embedUrl: embedUrl,
        accessToken: token,
        tokenType: models.TokenType.Embed,
        settings: {
          panes: { filters: { visible: false } },
          background: models.BackgroundType.Transparent,
        }
      });
    };
    loadConfig();
  }, []);

  return (
    <PowerBIEmbed
      embedConfig={embedConfig}
      cssClassName="report-container"
      getEmbeddedComponent={(report) => {
        report.on('loaded', () => console.log('Report loaded'));
        report.on('rendered', () => console.log('Report rendered'));
      }}
    />
  );
}`;

  const userOwnsDataCode = `// User Owns Data - JavaScript/React Example
import { PublicClientApplication } from '@azure/msal-browser';
import { MsalProvider, useMsal } from '@azure/msal-react';
import { PowerBIEmbed } from 'powerbi-client-react';

const msalConfig = {
  auth: {
    clientId: 'your-client-id',
    authority: 'https://login.microsoftonline.com/your-tenant-id',
    redirectUri: window.location.origin,
  }
};

const pca = new PublicClientApplication(msalConfig);

function EmbeddedReport() {
  const { instance, accounts } = useMsal();
  const [embedConfig, setEmbedConfig] = useState(null);

  useEffect(() => {
    const getToken = async () => {
      const tokenRequest = {
        scopes: ['https://analysis.windows.net/powerbi/api/.default'],
        account: accounts[0],
      };
      
      const response = await instance.acquireTokenSilent(tokenRequest);
      
      setEmbedConfig({
        type: 'report',
        id: 'your-report-id',
        embedUrl: 'your-embed-url',
        accessToken: response.accessToken,
        tokenType: models.TokenType.Aad,
        settings: {
          navContentPaneEnabled: false,
        }
      });
    };
    
    if (accounts.length > 0) getToken();
  }, [accounts, instance]);

  return <PowerBIEmbed embedConfig={embedConfig} />;
}

// Wrap your app with MsalProvider
<MsalProvider instance={pca}>
  <EmbeddedReport />
</MsalProvider>`;

  const effectiveIdentityCode = `// Effective Identity for Row-Level Security
// Backend token generation (Node.js)
const { PowerBIClient } = require('@azure/powerbi');

async function generateEmbedToken(req, res) {
  const { reportId, tenantId, username, roles } = req.body;
  
  const embedRequest = {
    accessLevel: 'View',
    identities: [{
      username: username,
      roles: roles,
      datasets: ['dataset-id'],
      // For custom data identity:
      customData: tenantId
    }]
  };
  
  const token = await powerbiClient.reports.generateToken(
    groupId,
    reportId,
    embedRequest
  );
  
  res.json({
    token: token.token,
    expiration: token.expiration,
    reportId: reportId
  });
}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Code2 className="h-7 w-7 text-orange-500" />
            Power BI Embedded Configurator
          </h1>
          <p className="text-sm md:text-base text-muted-foreground">
            Configure Power BI Embedded for seamless application integration
          </p>
        </div>
        <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/20" data-testid="badge-tool-type">
          Embedding Tool
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-orange-500/50 bg-orange-500/5" data-testid="card-recommended-sku">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Recommended SKU</CardTitle>
            <Server className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-xl font-bold text-orange-500" data-testid="text-recommended-sku">
              {recommendedSku.sku}
            </div>
            <p className="text-xs text-muted-foreground">
              {recommendedSku.vCores} vCores, {recommendedSku.memory}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-max-users">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Max Concurrent Users</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-max-users">
              {recommendedSku.maxConcurrentUsers}
            </div>
            <p className="text-xs text-muted-foreground">
              You need {capacityConfig.concurrentUsers}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-monthly-cost">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Est. Monthly Cost</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-monthly-cost">
              {formatCurrency(calculateMonthlyCost())}
            </div>
            <p className="text-xs text-muted-foreground">
              {capacityConfig.autoPauseEnabled ? "With auto-pause" : "Always on"}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-savings">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Auto-Pause Savings</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-savings">
              {capacityConfig.autoPauseEnabled 
                ? formatCurrency(recommendedSku.costPerMonth - calculateMonthlyCost())
                : "$0"}
            </div>
            <p className="text-xs text-muted-foreground">
              {capacityConfig.autoPauseEnabled ? `${capacityConfig.autoPauseHours}h paused daily` : "Enable to save"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="capacity" className="space-y-4">
        <TabsList data-testid="tabs-embedded">
          <TabsTrigger value="capacity" data-testid="tab-capacity">Capacity Planning</TabsTrigger>
          <TabsTrigger value="embedding" data-testid="tab-embedding">Embedding Modes</TabsTrigger>
          <TabsTrigger value="security" data-testid="tab-security">Security Configuration</TabsTrigger>
          <TabsTrigger value="performance" data-testid="tab-performance">Performance Optimization</TabsTrigger>
        </TabsList>

        <TabsContent value="capacity" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="h-5 w-5 text-orange-500" />
                  Capacity Calculator
                </CardTitle>
                <CardDescription>Estimate your capacity requirements</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Concurrent Users</Label>
                    <span className="font-mono text-sm" data-testid="text-concurrent-users">{capacityConfig.concurrentUsers}</span>
                  </div>
                  <Slider
                    value={[capacityConfig.concurrentUsers]}
                    onValueChange={(v) => setCapacityConfig(prev => ({ ...prev, concurrentUsers: v[0] }))}
                    min={1}
                    max={500}
                    step={5}
                    data-testid="slider-concurrent-users"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Reports Rendered/Hour</Label>
                    <span className="font-mono text-sm" data-testid="text-reports-hour">{capacityConfig.reportsRendered}</span>
                  </div>
                  <Slider
                    value={[capacityConfig.reportsRendered]}
                    onValueChange={(v) => setCapacityConfig(prev => ({ ...prev, reportsRendered: v[0] }))}
                    min={10}
                    max={1000}
                    step={10}
                    data-testid="slider-reports-hour"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Peak Usage Hours/Day</Label>
                    <span className="font-mono text-sm" data-testid="text-peak-hours">{capacityConfig.peakHoursPerDay}h</span>
                  </div>
                  <Slider
                    value={[capacityConfig.peakHoursPerDay]}
                    onValueChange={(v) => setCapacityConfig(prev => ({ ...prev, peakHoursPerDay: v[0] }))}
                    min={1}
                    max={24}
                    step={1}
                    data-testid="slider-peak-hours"
                  />
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <div className="space-y-0.5">
                    <Label>Enable Auto-Pause</Label>
                    <p className="text-xs text-muted-foreground">Pause capacity during off-hours (A-SKU only)</p>
                  </div>
                  <Switch
                    checked={capacityConfig.autoPauseEnabled}
                    onCheckedChange={(checked) => setCapacityConfig(prev => ({ ...prev, autoPauseEnabled: checked }))}
                    data-testid="switch-auto-pause"
                  />
                </div>

                {capacityConfig.autoPauseEnabled && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>Auto-Pause Hours/Day</Label>
                      <span className="font-mono text-sm" data-testid="text-pause-hours">{capacityConfig.autoPauseHours}h</span>
                    </div>
                    <Slider
                      value={[capacityConfig.autoPauseHours]}
                      onValueChange={(v) => setCapacityConfig(prev => ({ ...prev, autoPauseHours: v[0] }))}
                      min={0}
                      max={23}
                      step={1}
                      data-testid="slider-pause-hours"
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Info className="h-5 w-5 text-orange-500" />
                  Auto-Pause Recommendations
                </CardTitle>
                <CardDescription>Optimize costs with intelligent pausing</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <AlertTriangle className="h-4 w-4 text-orange-500" />
                    When to Use Auto-Pause
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• Development and testing environments</li>
                    <li>• Workloads with predictable off-hours</li>
                    <li>• Non-critical embedded scenarios</li>
                    <li>• Cost-sensitive deployments</li>
                  </ul>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <Clock className="h-4 w-4" />
                    Pause Considerations
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• ~30 second resume time when paused</li>
                    <li>• First user may experience delay</li>
                    <li>• Scheduled refreshes won't run while paused</li>
                    <li>• Use Azure Automation for scheduling</li>
                  </ul>
                </div>

                <div className="p-4 bg-muted/50 rounded-lg">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-sm font-medium">Your Potential Savings</span>
                    <Badge variant="secondary">{capacityConfig.autoPauseEnabled ? "Enabled" : "Disabled"}</Badge>
                  </div>
                  <div className="text-2xl font-bold text-green-600">
                    {capacityConfig.autoPauseEnabled 
                      ? `${Math.round((1 - calculateMonthlyCost() / recommendedSku.costPerMonth) * 100)}% savings`
                      : "Enable to calculate"}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>A-SKU vs EM-SKU Comparison</CardTitle>
              <CardDescription>Choose the right SKU type for your embedding scenario</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>vCores</TableHead>
                      <TableHead>Memory</TableHead>
                      <TableHead className="text-right">Hourly Cost</TableHead>
                      <TableHead className="text-right">Monthly Cost</TableHead>
                      <TableHead className="text-right">Max Users</TableHead>
                      <TableHead>Auto-Pause</TableHead>
                      <TableHead>Best For</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {skuData.map((sku) => (
                      <TableRow 
                        key={sku.sku} 
                        className={recommendedSku.sku === sku.sku ? "bg-orange-500/5" : ""}
                        data-testid={`row-sku-${sku.sku.toLowerCase()}`}
                      >
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            {sku.sku}
                            {recommendedSku.sku === sku.sku && (
                              <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/20">Recommended</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={sku.type === "A-SKU" ? "default" : "secondary"}>
                            {sku.type}
                          </Badge>
                        </TableCell>
                        <TableCell>{sku.vCores}</TableCell>
                        <TableCell>{sku.memory}</TableCell>
                        <TableCell className="text-right">
                          {sku.costPerHour > 0 ? `$${sku.costPerHour}/hr` : "N/A"}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatCurrency(sku.costPerMonth)}
                        </TableCell>
                        <TableCell className="text-right">{sku.maxConcurrentUsers}</TableCell>
                        <TableCell>
                          {sku.autoPause ? (
                            <CheckCircle className="h-4 w-4 text-green-500" />
                          ) : (
                            <XCircle className="h-4 w-4 text-muted-foreground" />
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{sku.description}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="embedding" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            {embeddingModes.map((mode, index) => (
              <Card key={index} className={selectedEmbedMode === (index === 0 ? "app-owns-data" : "user-owns-data") ? "border-orange-500/50" : ""}>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      {index === 0 ? <Building2 className="h-5 w-5 text-orange-500" /> : <UserCheck className="h-5 w-5 text-orange-500" />}
                      {mode.mode}
                    </span>
                    <Button 
                      variant={selectedEmbedMode === (index === 0 ? "app-owns-data" : "user-owns-data") ? "default" : "outline"}
                      size="sm"
                      onClick={() => setSelectedEmbedMode(index === 0 ? "app-owns-data" : "user-owns-data")}
                      data-testid={`button-select-${index === 0 ? "app-owns" : "user-owns"}`}
                    >
                      {selectedEmbedMode === (index === 0 ? "app-owns-data" : "user-owns-data") ? "Selected" : "Select"}
                    </Button>
                  </CardTitle>
                  <CardDescription>{mode.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <h4 className="text-sm font-medium mb-2">Best For:</h4>
                    <div className="flex flex-wrap gap-1">
                      {mode.bestFor.map((use, i) => (
                        <Badge key={i} variant="outline" className="text-xs">{use}</Badge>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <span className="text-muted-foreground">Auth Flow:</span>
                      <p className="font-medium">{mode.authFlow}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Token Type:</span>
                      <p className="font-medium">{mode.tokenType}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <h4 className="text-sm font-medium text-green-600 mb-2 flex items-center gap-1">
                        <CheckCircle className="h-3 w-3" /> Pros
                      </h4>
                      <ul className="text-xs space-y-1 text-muted-foreground">
                        {mode.pros.map((pro, i) => (
                          <li key={i}>• {pro}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-sm font-medium text-red-600 mb-2 flex items-center gap-1">
                        <XCircle className="h-3 w-3" /> Cons
                      </h4>
                      <ul className="text-xs space-y-1 text-muted-foreground">
                        {mode.cons.map((con, i) => (
                          <li key={i}>• {con}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ArrowRight className="h-5 w-5 text-orange-500" />
                Authentication Flow: {selectedEmbedMode === "app-owns-data" ? "App Owns Data" : "User Owns Data"}
              </CardTitle>
              <CardDescription>Token generation and authentication process</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="p-4 bg-muted/50 rounded-lg font-mono text-sm" data-testid="text-auth-flow">
                {selectedEmbedMode === "app-owns-data" ? (
                  <div className="space-y-2">
                    <p>1. User accesses your application</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>2. Your app backend authenticates with Azure AD (Service Principal)</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>3. Backend calls Power BI REST API to generate embed token</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>4. Backend returns embed token + embed URL to frontend</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>5. Frontend uses powerbi-client SDK to embed report</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>6. Report renders in iframe with embed token authentication</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p>1. User accesses your application</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>2. User authenticates via Azure AD (OAuth 2.0 / MSAL)</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>3. Frontend acquires Azure AD token with Power BI scopes</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>4. Frontend uses powerbi-client SDK with AAD token</p>
                    <p className="pl-4 text-muted-foreground">↓</p>
                    <p>5. Report renders with user's own identity and permissions</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Code2 className="h-5 w-5 text-orange-500" />
                  Code Sample: {selectedEmbedMode === "app-owns-data" ? "App Owns Data" : "User Owns Data"}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => copyToClipboard(selectedEmbedMode === "app-owns-data" ? appOwnsDataCode : userOwnsDataCode, "embed-code")}
                  data-testid="button-copy-embed-code"
                >
                  {copiedCode === "embed-code" ? <CheckCircle className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                  {copiedCode === "embed-code" ? "Copied!" : "Copy"}
                </Button>
              </CardTitle>
              <CardDescription>Ready-to-use React implementation</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <pre className="p-4 bg-muted rounded-lg text-xs overflow-x-auto" data-testid="code-embed-sample">
                  {selectedEmbedMode === "app-owns-data" ? appOwnsDataCode : userOwnsDataCode}
                </pre>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-orange-500" />
                Use Case Decision Tree
              </CardTitle>
              <CardDescription>Choose the right embedding mode for your scenario</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="p-4 border rounded-lg">
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-orange-500" />
                      Choose App Owns Data when:
                    </h4>
                    <ul className="text-sm space-y-2 text-muted-foreground">
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Users are external customers without Azure AD
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Building a SaaS product with embedded analytics
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Need complete control over user experience
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Users should not need Power BI licenses
                      </li>
                    </ul>
                  </div>

                  <div className="p-4 border rounded-lg">
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <UserCheck className="h-4 w-4 text-orange-500" />
                      Choose User Owns Data when:
                    </h4>
                    <ul className="text-sm space-y-2 text-muted-foreground">
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Users are internal employees with Azure AD
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Users already have Power BI Pro/PPU licenses
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Need native RLS without custom token logic
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        Embedding in SharePoint or Teams
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-orange-500" />
                  Row-Level Security Patterns
                </CardTitle>
                <CardDescription>Implement data security in embedded context</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {rlsPatterns.map((pattern, index) => (
                  <div 
                    key={index} 
                    className={`p-4 border rounded-lg cursor-pointer transition-colors ${selectedRlsPattern === pattern.pattern.toLowerCase().replace(' ', '-') ? 'border-orange-500/50 bg-orange-500/5' : 'hover-elevate'}`}
                    onClick={() => setSelectedRlsPattern(pattern.pattern.toLowerCase().replace(' ', '-'))}
                    data-testid={`card-rls-${pattern.pattern.toLowerCase().replace(' ', '-')}`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium">{pattern.pattern}</h4>
                      <Badge variant={pattern.complexity === "Low" ? "secondary" : pattern.complexity === "Medium" ? "outline" : "default"}>
                        {pattern.complexity}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-2">{pattern.description}</p>
                    <div className="p-2 bg-muted rounded font-mono text-xs">
                      {pattern.example}
                    </div>
                    <p className="text-xs text-muted-foreground mt-2">
                      <span className="font-medium">Use case:</span> {pattern.useCase}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Key className="h-5 w-5 text-orange-500" />
                  Effective Identity Configuration
                </CardTitle>
                <CardDescription>Pass user identity through embed tokens</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Identity Properties</h4>
                  <Table>
                    <TableBody>
                      <TableRow>
                        <TableCell className="font-medium">username</TableCell>
                        <TableCell className="text-muted-foreground">User identifier for USERPRINCIPALNAME()</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">roles</TableCell>
                        <TableCell className="text-muted-foreground">Array of RLS role names to apply</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">datasets</TableCell>
                        <TableCell className="text-muted-foreground">Dataset IDs for the identity</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">customData</TableCell>
                        <TableCell className="text-muted-foreground">Custom value for CUSTOMDATA()</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>

                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-medium flex items-center gap-2 mb-2">
                    <AlertTriangle className="h-4 w-4 text-orange-500" />
                    Security Best Practices
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• Never expose service principal credentials to frontend</li>
                    <li>• Validate user identity on backend before token generation</li>
                    <li>• Use short token expiration times (default: 1 hour)</li>
                    <li>• Implement token refresh logic before expiration</li>
                  </ul>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Code2 className="h-5 w-5 text-orange-500" />
                  Effective Identity Code Sample
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => copyToClipboard(effectiveIdentityCode, "identity-code")}
                  data-testid="button-copy-identity-code"
                >
                  {copiedCode === "identity-code" ? <CheckCircle className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                  {copiedCode === "identity-code" ? "Copied!" : "Copy"}
                </Button>
              </CardTitle>
              <CardDescription>Backend token generation with RLS</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <pre className="p-4 bg-muted rounded-lg text-xs overflow-x-auto" data-testid="code-identity-sample">
                  {effectiveIdentityCode}
                </pre>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-orange-500" />
                Multi-Tenant Patterns
              </CardTitle>
              <CardDescription>Implement data isolation for SaaS applications</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Single Dataset + RLS</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    One dataset with tenant column filtered by RLS
                  </p>
                  <div className="space-y-1 text-xs">
                    <Badge variant="secondary">Cost: Low</Badge>
                    <Badge variant="outline" className="ml-1">Complexity: Low</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Best for: Small number of tenants with similar data
                  </p>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Dataset per Tenant</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Separate datasets for each tenant
                  </p>
                  <div className="space-y-1 text-xs">
                    <Badge variant="secondary">Cost: Medium</Badge>
                    <Badge variant="outline" className="ml-1">Complexity: Medium</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Best for: Tenants with different schemas or data sources
                  </p>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Workspace per Tenant</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Complete isolation with separate workspaces
                  </p>
                  <div className="space-y-1 text-xs">
                    <Badge variant="secondary">Cost: High</Badge>
                    <Badge variant="outline" className="ml-1">Complexity: High</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Best for: Enterprise tenants with strict isolation needs
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="performance" className="space-y-4">
          <div className="grid gap-6 lg:grid-cols-2">
            {performanceTips.map((section, index) => (
              <Card key={index}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {section.category === "Rendering" && <Eye className="h-5 w-5 text-orange-500" />}
                    {section.category === "Caching" && <Database className="h-5 w-5 text-orange-500" />}
                    {section.category === "Mobile" && <Smartphone className="h-5 w-5 text-orange-500" />}
                    {section.category === "Monitoring" && <Activity className="h-5 w-5 text-orange-500" />}
                    {section.category} Optimization
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {section.tips.map((tip, tipIndex) => (
                      <li key={tipIndex} className="flex items-start gap-2 text-sm" data-testid={`tip-${section.category.toLowerCase()}-${tipIndex}`}>
                        <CheckCircle className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Zap className="h-5 w-5 text-orange-500" />
                Pre-load Techniques
              </CardTitle>
              <CardDescription>Improve perceived performance with strategic pre-loading</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Phased Embedding</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Show skeleton/loading state while report loads in background
                  </p>
                  <div className="p-3 bg-muted rounded font-mono text-xs">
                    {`report.on('loaded', () => setLoading(false));`}
                  </div>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Token Pre-fetching</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Generate tokens before user navigates to report
                  </p>
                  <div className="p-3 bg-muted rounded font-mono text-xs">
                    {`useEffect(() => prefetchToken(reportId), []);`}
                  </div>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Bootstrap Preloading</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Use powerbi.preload() to initialize SDK early
                  </p>
                  <div className="p-3 bg-muted rounded font-mono text-xs">
                    {`powerbi.preload(embedConfig);`}
                  </div>
                </div>

                <div className="p-4 border rounded-lg">
                  <h4 className="font-medium mb-2">Lazy Report Loading</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Only load reports when they become visible
                  </p>
                  <div className="p-3 bg-muted rounded font-mono text-xs">
                    {`<IntersectionObserver onVisible={loadReport} />`}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <RefreshCw className="h-5 w-5 text-orange-500" />
                Monitoring & Diagnostics
              </CardTitle>
              <CardDescription>Track embedding health and performance metrics</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>How to Track</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow data-testid="row-metric-render">
                    <TableCell className="font-medium">Render Time</TableCell>
                    <TableCell className="text-muted-foreground">Time from embed() to rendered event</TableCell>
                    <TableCell>&lt; 3 seconds</TableCell>
                    <TableCell>report.on('rendered') timing</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-metric-token">
                    <TableCell className="font-medium">Token Generation</TableCell>
                    <TableCell className="text-muted-foreground">Time to generate embed token</TableCell>
                    <TableCell>&lt; 500ms</TableCell>
                    <TableCell>Backend API metrics</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-metric-capacity">
                    <TableCell className="font-medium">Capacity Utilization</TableCell>
                    <TableCell className="text-muted-foreground">Percentage of capacity in use</TableCell>
                    <TableCell>&lt; 70%</TableCell>
                    <TableCell>Azure Portal / Metrics</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-metric-throttle">
                    <TableCell className="font-medium">Throttling Events</TableCell>
                    <TableCell className="text-muted-foreground">Number of requests throttled</TableCell>
                    <TableCell>0</TableCell>
                    <TableCell>Capacity metrics logs</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-metric-error">
                    <TableCell className="font-medium">Embed Errors</TableCell>
                    <TableCell className="text-muted-foreground">Failed embed attempts</TableCell>
                    <TableCell>&lt; 1%</TableCell>
                    <TableCell>report.on('error') handler</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
