import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  CheckCircle,
  AlertTriangle,
  Shield,
  Key,
  Settings,
  AlertCircle,
  HelpCircle,
  Lock,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { GatewayConfig } from "./types";

interface ClusterPlanningStepProps {
  config: GatewayConfig;
  setConfig: (config: GatewayConfig) => void;
}

export function ClusterPlanningStep({ config, setConfig }: ClusterPlanningStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-cluster-planning">Gateway Cluster Planning</h2>
        <p className="text-muted-foreground">
          Configure gateway clustering for redundancy and load balancing
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Enable High Availability</CardTitle>
            <Switch
              checked={config.haEnabled}
              onCheckedChange={(checked) => setConfig({ ...config, haEnabled: checked })}
              disabled={config.gatewayType === "personal"}
              data-testid="switch-ha-enabled"
            />
          </div>
          {config.gatewayType === "personal" && (
            <CardDescription className="flex items-center gap-2 text-yellow-600">
              <AlertTriangle className="h-4 w-4" />
              High availability is only available with Standard gateway
            </CardDescription>
          )}
        </CardHeader>
      </Card>

      {config.haEnabled && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Cluster Configuration</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="cluster-name">Cluster Name *</Label>
                  <Input
                    id="cluster-name"
                    placeholder="e.g., Enterprise Data Gateway Cluster"
                    value={config.clusterName}
                    onChange={(e) => setConfig({ ...config, clusterName: e.target.value })}
                    data-testid="input-cluster-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cluster-members">Number of Cluster Members</Label>
                  <Select
                    value={config.clusterMembers.toString()}
                    onValueChange={(val) => setConfig({ ...config, clusterMembers: parseInt(val) })}
                  >
                    <SelectTrigger id="cluster-members" data-testid="select-cluster-members">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2">2 members</SelectItem>
                      <SelectItem value="3">3 members (recommended)</SelectItem>
                      <SelectItem value="4">4 members</SelectItem>
                      <SelectItem value="5">5 members</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cluster-region">Deployment Region</Label>
                  <Select
                    value={config.clusterRegion}
                    onValueChange={(val) => setConfig({ ...config, clusterRegion: val })}
                  >
                    <SelectTrigger id="cluster-region" data-testid="select-cluster-region">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="us-east">US East (Virginia)</SelectItem>
                      <SelectItem value="us-west">US West (California)</SelectItem>
                      <SelectItem value="us-central">US Central (Texas)</SelectItem>
                      <SelectItem value="eu-west">Europe West (Netherlands)</SelectItem>
                      <SelectItem value="eu-north">Europe North (Ireland)</SelectItem>
                      <SelectItem value="asia-pacific">Asia Pacific (Singapore)</SelectItem>
                      <SelectItem value="australia">Australia (Sydney)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Load Balancing Strategy</Label>
                <RadioGroup
                  value={config.loadBalancing}
                  onValueChange={(val: string) => setConfig({ ...config, loadBalancing: val as GatewayConfig["loadBalancing"] })}
                  className="grid gap-3 md:grid-cols-3"
                >
                  <div className="flex items-center space-x-2 p-3 rounded-lg border">
                    <RadioGroupItem value="round-robin" id="lb-rr" data-testid="radio-round-robin" />
                    <Label htmlFor="lb-rr" className="flex-1 cursor-pointer">
                      <div className="font-medium">Round Robin</div>
                      <div className="text-xs text-muted-foreground">Distribute evenly across members</div>
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2 p-3 rounded-lg border">
                    <RadioGroupItem value="least-connections" id="lb-lc" data-testid="radio-least-connections" />
                    <Label htmlFor="lb-lc" className="flex-1 cursor-pointer">
                      <div className="font-medium">Least Connections</div>
                      <div className="text-xs text-muted-foreground">Route to least busy member</div>
                    </Label>
                  </div>
                  <div className="flex items-center space-x-2 p-3 rounded-lg border">
                    <RadioGroupItem value="failover" id="lb-fo" data-testid="radio-failover" />
                    <Label htmlFor="lb-fo" className="flex-1 cursor-pointer">
                      <div className="font-medium">Failover Only</div>
                      <div className="text-xs text-muted-foreground">Active-passive configuration</div>
                    </Label>
                  </div>
                </RadioGroup>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-primary" />
                Clustering Recommendations
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                <div className="flex items-start gap-3 p-3 rounded-lg bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-900">
                  <CheckCircle className="h-5 w-5 text-green-600 mt-0.5" />
                  <div>
                    <p className="font-medium text-green-800 dark:text-green-200">Use 3 or more members for production</p>
                    <p className="text-sm text-green-700 dark:text-green-300">Ensures availability even if one member fails during maintenance</p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900">
                  <AlertCircle className="h-5 w-5 text-blue-600 mt-0.5" />
                  <div>
                    <p className="font-medium text-blue-800 dark:text-blue-200">Deploy members on separate servers</p>
                    <p className="text-sm text-blue-700 dark:text-blue-300">Avoid single points of failure by using different physical or virtual machines</p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900">
                  <AlertCircle className="h-5 w-5 text-blue-600 mt-0.5" />
                  <div>
                    <p className="font-medium text-blue-800 dark:text-blue-200">Use consistent specifications</p>
                    <p className="text-sm text-blue-700 dark:text-blue-300">All cluster members should have similar CPU, memory, and network capabilities</p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
