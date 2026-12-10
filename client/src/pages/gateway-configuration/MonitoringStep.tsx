import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  AlertTriangle,
  Monitor,
  Wifi,
} from "lucide-react";
import { GatewayConfig } from "./types";

interface MonitoringStepProps {
  config: GatewayConfig;
  setConfig: (config: GatewayConfig) => void;
}

export function MonitoringStep({ config, setConfig }: MonitoringStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-monitoring">Monitoring Setup</h2>
        <p className="text-muted-foreground">
          Configure alerts and performance thresholds for gateway monitoring
        </p>
      </div>

      <Card data-testid="card-alert-settings">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-primary" />
            Alert Configuration
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg border">
              <div>
                <Label htmlFor="alert-failure" className="font-medium">Alert on Refresh Failure</Label>
                <p className="text-xs text-muted-foreground">Get notified when data refresh fails</p>
              </div>
              <Switch
                id="alert-failure"
                checked={config.monitoring.alertOnFailure}
                onCheckedChange={(val) => setConfig({ 
                  ...config, 
                  monitoring: { ...config.monitoring, alertOnFailure: val } 
                })}
                data-testid="switch-alert-failure"
              />
            </div>

            <div className="flex items-center justify-between p-3 rounded-lg border">
              <div>
                <Label htmlFor="alert-slow" className="font-medium">Alert on Slow Refresh</Label>
                <p className="text-xs text-muted-foreground">Get notified when refresh exceeds threshold</p>
              </div>
              <Switch
                id="alert-slow"
                checked={config.monitoring.alertOnSlowRefresh}
                onCheckedChange={(val) => setConfig({ 
                  ...config, 
                  monitoring: { ...config.monitoring, alertOnSlowRefresh: val } 
                })}
                data-testid="switch-alert-slow"
              />
            </div>

            {config.monitoring.alertOnSlowRefresh && (
              <div className="space-y-2 ml-4">
                <Label htmlFor="slow-threshold">Slow Refresh Threshold (minutes)</Label>
                <Input
                  id="slow-threshold"
                  type="number"
                  min="5"
                  max="120"
                  value={config.monitoring.slowRefreshThresholdMinutes}
                  onChange={(e) => setConfig({ 
                    ...config, 
                    monitoring: { ...config.monitoring, slowRefreshThresholdMinutes: parseInt(e.target.value) || 30 } 
                  })}
                  data-testid="input-slow-threshold"
                />
              </div>
            )}

            <div className="flex items-center justify-between p-3 rounded-lg border">
              <div>
                <Label htmlFor="alert-memory" className="font-medium">Alert on High Memory Usage</Label>
                <p className="text-xs text-muted-foreground">Get notified when memory exceeds threshold</p>
              </div>
              <Switch
                id="alert-memory"
                checked={config.monitoring.alertOnHighMemory}
                onCheckedChange={(val) => setConfig({ 
                  ...config, 
                  monitoring: { ...config.monitoring, alertOnHighMemory: val } 
                })}
                data-testid="switch-alert-memory"
              />
            </div>

            {config.monitoring.alertOnHighMemory && (
              <div className="space-y-2 ml-4">
                <div className="flex items-center justify-between">
                  <Label htmlFor="memory-threshold">Memory Threshold (%)</Label>
                  <span className="text-sm text-muted-foreground">{config.monitoring.highMemoryThresholdPercent}%</span>
                </div>
                <Input
                  id="memory-threshold"
                  type="range"
                  min="50"
                  max="95"
                  step="5"
                  value={config.monitoring.highMemoryThresholdPercent}
                  onChange={(e) => setConfig({ 
                    ...config, 
                    monitoring: { ...config.monitoring, highMemoryThresholdPercent: parseInt(e.target.value) } 
                  })}
                  data-testid="input-memory-threshold"
                />
              </div>
            )}

            <div className="flex items-center justify-between p-3 rounded-lg border">
              <div>
                <Label htmlFor="alert-offline" className="font-medium">Alert on Gateway Offline</Label>
                <p className="text-xs text-muted-foreground">Get notified when gateway becomes unavailable</p>
              </div>
              <Switch
                id="alert-offline"
                checked={config.monitoring.alertOnOffline}
                onCheckedChange={(val) => setConfig({ 
                  ...config, 
                  monitoring: { ...config.monitoring, alertOnOffline: val } 
                })}
                data-testid="switch-alert-offline"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-notification-settings">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Wifi className="h-5 w-5 text-primary" />
            Notification Channels
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email-recipients">Email Recipients</Label>
            <Input
              id="email-recipients"
              placeholder="admin@company.com, ops@company.com"
              value={config.monitoring.emailRecipients}
              onChange={(e) => setConfig({ 
                ...config, 
                monitoring: { ...config.monitoring, emailRecipients: e.target.value } 
              })}
              data-testid="input-email-recipients"
            />
            <p className="text-xs text-muted-foreground">Comma-separated list of email addresses</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="webhook-url">Webhook URL (Optional)</Label>
            <Input
              id="webhook-url"
              placeholder="https://hooks.slack.com/services/..."
              value={config.monitoring.webhookUrl}
              onChange={(e) => setConfig({ 
                ...config, 
                monitoring: { ...config.monitoring, webhookUrl: e.target.value } 
              })}
              data-testid="input-webhook-url"
            />
            <p className="text-xs text-muted-foreground">For integrations with Slack, Teams, or other services</p>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="card-performance-settings">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Monitor className="h-5 w-5 text-primary" />
            Performance Monitoring
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="log-retention">Log Retention (days)</Label>
            <Select
              value={config.monitoring.logRetentionDays.toString()}
              onValueChange={(val) => setConfig({ 
                ...config, 
                monitoring: { ...config.monitoring, logRetentionDays: parseInt(val) } 
              })}
            >
              <SelectTrigger id="log-retention" data-testid="select-log-retention">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="14">14 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="60">60 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg border">
            <div>
              <Label htmlFor="perf-baseline" className="font-medium">Enable Performance Baselining</Label>
              <p className="text-xs text-muted-foreground">Collect metrics to establish normal performance patterns</p>
            </div>
            <Switch
              id="perf-baseline"
              checked={config.monitoring.performanceBaseline}
              onCheckedChange={(val) => setConfig({ 
                ...config, 
                monitoring: { ...config.monitoring, performanceBaseline: val } 
              })}
              data-testid="switch-perf-baseline"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
