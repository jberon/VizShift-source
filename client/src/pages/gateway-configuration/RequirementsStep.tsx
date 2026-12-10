import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowRight,
  CheckCircle,
  AlertTriangle,
  Server,
  User,
  Database,
  Network,
  Zap,
  Globe,
} from "lucide-react";
import { GatewayConfig } from "./types";
import { PREREQUISITES } from "./constants";

interface RequirementsStepProps {
  config: GatewayConfig;
  setConfig: (config: GatewayConfig) => void;
}

export function RequirementsStep({ config, setConfig }: RequirementsStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-requirements">Gateway Requirements Check</h2>
        <p className="text-muted-foreground">
          Verify your infrastructure meets the requirements for gateway deployment
        </p>
      </div>

      <Card data-testid="card-architecture-diagram">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Network className="h-5 w-5 text-primary" />
            Architecture Overview
          </CardTitle>
          <CardDescription>Visual flow of data from on-premises sources through the gateway to Power BI Service</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center gap-2 p-6 bg-muted/30 rounded-lg overflow-x-auto">
            <div className="flex flex-col items-center gap-2 min-w-[120px]">
              <div className="flex items-center justify-center w-16 h-16 rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Database className="h-8 w-8 text-blue-600" />
              </div>
              <span className="text-xs font-medium text-center">On-Premises<br/>Data Sources</span>
              <div className="flex flex-wrap gap-1 justify-center">
                <Badge variant="outline" className="text-xs">SQL Server</Badge>
                <Badge variant="outline" className="text-xs">Oracle</Badge>
                <Badge variant="outline" className="text-xs">Files</Badge>
              </div>
            </div>
            <ArrowRight className="h-6 w-6 text-muted-foreground flex-shrink-0" />
            <div className="flex flex-col items-center gap-2 min-w-[120px]">
              <div className="flex items-center justify-center w-16 h-16 rounded-lg bg-green-100 dark:bg-green-900/30">
                <Server className="h-8 w-8 text-green-600" />
              </div>
              <span className="text-xs font-medium text-center">On-Premises<br/>Data Gateway</span>
              <Badge className="text-xs">Encrypted</Badge>
            </div>
            <ArrowRight className="h-6 w-6 text-muted-foreground flex-shrink-0" />
            <div className="flex flex-col items-center gap-2 min-w-[120px]">
              <div className="flex items-center justify-center w-16 h-16 rounded-lg bg-purple-100 dark:bg-purple-900/30">
                <Globe className="h-8 w-8 text-purple-600" />
              </div>
              <span className="text-xs font-medium text-center">Azure<br/>Service Bus</span>
              <Badge variant="outline" className="text-xs">HTTPS 443</Badge>
            </div>
            <ArrowRight className="h-6 w-6 text-muted-foreground flex-shrink-0" />
            <div className="flex flex-col items-center gap-2 min-w-[120px]">
              <div className="flex items-center justify-center w-16 h-16 rounded-lg bg-orange-100 dark:bg-orange-900/30">
                <Zap className="h-8 w-8 text-orange-600" />
              </div>
              <span className="text-xs font-medium text-center">Power BI<br/>Service</span>
              <Badge variant="outline" className="text-xs">Cloud</Badge>
            </div>
          </div>
          <p className="text-xs text-muted-foreground text-center mt-4">
            The gateway uses outbound HTTPS connections only. No inbound ports need to be opened in your firewall.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card
          className={`cursor-pointer transition-all ${
            config.gatewayType === "standard" ? "ring-2 ring-primary" : "hover-elevate"
          }`}
          onClick={() => setConfig({ ...config, gatewayType: "standard" })}
          data-testid="card-gateway-standard"
        >
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                <Server className="h-6 w-6 text-primary" />
              </div>
              <div>
                <CardTitle className="flex items-center gap-2">
                  Standard Gateway
                  <Badge>Recommended</Badge>
                </CardTitle>
                <CardDescription>For enterprise deployments</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              On-premises gateway for enterprise data refresh and DirectQuery across multiple users
            </p>
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Supports clustering for high availability
              </div>
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Shared across organization
              </div>
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Centralized management
              </div>
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Kerberos SSO support
              </div>
            </div>
          </CardContent>
        </Card>

        <Card
          className={`cursor-pointer transition-all ${
            config.gatewayType === "personal" ? "ring-2 ring-primary" : "hover-elevate"
          }`}
          onClick={() => setConfig({ ...config, gatewayType: "personal" })}
          data-testid="card-gateway-personal"
        >
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-muted">
                <User className="h-6 w-6 text-muted-foreground" />
              </div>
              <div>
                <CardTitle>Personal Gateway</CardTitle>
                <CardDescription>For individual use</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Personal mode gateway for individual development and testing scenarios
            </p>
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Quick setup for development
              </div>
              <div className="flex items-center gap-2 text-green-600">
                <CheckCircle className="h-4 w-4" />
                Runs on desktop
              </div>
              <div className="flex items-center gap-2 text-yellow-600">
                <AlertTriangle className="h-4 w-4" />
                Single user only
              </div>
              <div className="flex items-center gap-2 text-yellow-600">
                <AlertTriangle className="h-4 w-4" />
                No clustering support
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {config.gatewayType && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Gateway Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="gateway-name">Gateway Name *</Label>
                <Input
                  id="gateway-name"
                  placeholder="e.g., Production Data Gateway"
                  value={config.gatewayName}
                  onChange={(e) => setConfig({ ...config, gatewayName: e.target.value })}
                  data-testid="input-gateway-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="gateway-description">Description</Label>
                <Textarea
                  id="gateway-description"
                  placeholder="Describe the purpose of this gateway..."
                  value={config.description}
                  onChange={(e) => setConfig({ ...config, description: e.target.value })}
                  data-testid="input-gateway-description"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-primary" />
                Prerequisites Checklist
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {PREREQUISITES[config.gatewayType].map((prereq, index) => (
                  <div key={index} className="flex items-center gap-3 p-2 rounded-lg bg-muted/50">
                    <Checkbox id={`prereq-${index}`} data-testid={`checkbox-prereq-${index}`} />
                    <Label htmlFor={`prereq-${index}`} className="flex-1 cursor-pointer">
                      {prereq.item}
                    </Label>
                    {prereq.required ? (
                      <Badge variant="destructive">Required</Badge>
                    ) : (
                      <Badge variant="outline">Recommended</Badge>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
