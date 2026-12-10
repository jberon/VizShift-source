import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Clock } from "lucide-react";
import { GatewayConfig } from "./types";

interface RefreshScheduleStepProps {
  config: GatewayConfig;
  setConfig: (config: GatewayConfig) => void;
}

export function RefreshScheduleStep({ config, setConfig }: RefreshScheduleStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2">Refresh Schedule Planning</h2>
        <p className="text-muted-foreground">
          Configure data refresh schedules and resource limits
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Refresh Schedule</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <RadioGroup
            value={config.refreshSchedule}
            onValueChange={(val: string) => setConfig({ ...config, refreshSchedule: val as GatewayConfig["refreshSchedule"] })}
            className="grid gap-3 md:grid-cols-4"
          >
            <div className="flex items-center space-x-2 p-3 rounded-lg border">
              <RadioGroupItem value="hourly" id="sch-hourly" data-testid="radio-hourly" />
              <Label htmlFor="sch-hourly" className="cursor-pointer">
                <div className="font-medium">Hourly</div>
                <div className="text-xs text-muted-foreground">Every hour</div>
              </Label>
            </div>
            <div className="flex items-center space-x-2 p-3 rounded-lg border">
              <RadioGroupItem value="daily" id="sch-daily" data-testid="radio-daily" />
              <Label htmlFor="sch-daily" className="cursor-pointer">
                <div className="font-medium">Daily</div>
                <div className="text-xs text-muted-foreground">Once per day</div>
              </Label>
            </div>
            <div className="flex items-center space-x-2 p-3 rounded-lg border">
              <RadioGroupItem value="weekly" id="sch-weekly" data-testid="radio-weekly" />
              <Label htmlFor="sch-weekly" className="cursor-pointer">
                <div className="font-medium">Weekly</div>
                <div className="text-xs text-muted-foreground">Once per week</div>
              </Label>
            </div>
            <div className="flex items-center space-x-2 p-3 rounded-lg border">
              <RadioGroupItem value="custom" id="sch-custom" data-testid="radio-custom" />
              <Label htmlFor="sch-custom" className="cursor-pointer">
                <div className="font-medium">Custom</div>
                <div className="text-xs text-muted-foreground">Cron expression</div>
              </Label>
            </div>
          </RadioGroup>

          {config.refreshSchedule === "custom" && (
            <div className="space-y-2">
              <Label htmlFor="custom-cron">Cron Expression</Label>
              <Input
                id="custom-cron"
                placeholder="e.g., 0 */6 * * *"
                value={config.customCron || ""}
                onChange={(e) => setConfig({ ...config, customCron: e.target.value })}
                data-testid="input-custom-cron"
              />
              <p className="text-xs text-muted-foreground">
                Format: minute hour day-of-month month day-of-week
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Resource Limits</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="refresh-timeout">Refresh Timeout (minutes)</Label>
              <span className="text-sm text-muted-foreground">{config.refreshTimeout} min</span>
            </div>
            <Input
              id="refresh-timeout"
              type="range"
              min="15"
              max="240"
              step="15"
              value={config.refreshTimeout}
              onChange={(e) => setConfig({ ...config, refreshTimeout: parseInt(e.target.value) })}
              className="w-full"
              data-testid="input-refresh-timeout"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>15 min</span>
              <span>240 min</span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="memory-limit">Memory Limit (MB)</Label>
              <span className="text-sm text-muted-foreground">{config.memoryLimit} MB</span>
            </div>
            <Input
              id="memory-limit"
              type="range"
              min="1024"
              max="16384"
              step="1024"
              value={config.memoryLimit}
              onChange={(e) => setConfig({ ...config, memoryLimit: parseInt(e.target.value) })}
              className="w-full"
              data-testid="input-memory-limit"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>1 GB</span>
              <span>16 GB</span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="concurrent-requests">Concurrent Requests</Label>
              <span className="text-sm text-muted-foreground">{config.concurrentRequests}</span>
            </div>
            <Input
              id="concurrent-requests"
              type="range"
              min="1"
              max="50"
              step="1"
              value={config.concurrentRequests}
              onChange={(e) => setConfig({ ...config, concurrentRequests: parseInt(e.target.value) })}
              className="w-full"
              data-testid="input-concurrent-requests"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>1</span>
              <span>50</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
            Off-Peak Hours & Staggered Refresh
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="offpeak-start">Off-Peak Hours Start</Label>
              <Select
                value={config.offPeakHoursStart}
                onValueChange={(val) => setConfig({ ...config, offPeakHoursStart: val })}
              >
                <SelectTrigger id="offpeak-start" data-testid="select-offpeak-start">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 24 }, (_, i) => (
                    <SelectItem key={i} value={`${i.toString().padStart(2, "0")}:00`}>
                      {`${i.toString().padStart(2, "0")}:00`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="offpeak-end">Off-Peak Hours End</Label>
              <Select
                value={config.offPeakHoursEnd}
                onValueChange={(val) => setConfig({ ...config, offPeakHoursEnd: val })}
              >
                <SelectTrigger id="offpeak-end" data-testid="select-offpeak-end">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 24 }, (_, i) => (
                    <SelectItem key={i} value={`${i.toString().padStart(2, "0")}:00`}>
                      {`${i.toString().padStart(2, "0")}:00`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg border">
            <div>
              <Label htmlFor="staggered-refresh" className="font-medium">Enable Staggered Refresh</Label>
              <p className="text-xs text-muted-foreground">Spread refreshes over time to reduce peak load</p>
            </div>
            <Switch
              id="staggered-refresh"
              checked={config.staggeredRefresh}
              onCheckedChange={(val) => setConfig({ ...config, staggeredRefresh: val })}
              data-testid="switch-staggered-refresh"
            />
          </div>
          {config.staggeredRefresh && (
            <div className="space-y-2">
              <Label htmlFor="stagger-interval">Stagger Interval (minutes)</Label>
              <Select
                value={config.staggerIntervalMinutes.toString()}
                onValueChange={(val) => setConfig({ ...config, staggerIntervalMinutes: parseInt(val) })}
              >
                <SelectTrigger id="stagger-interval" data-testid="select-stagger-interval">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">5 minutes</SelectItem>
                  <SelectItem value="10">10 minutes</SelectItem>
                  <SelectItem value="15">15 minutes</SelectItem>
                  <SelectItem value="30">30 minutes</SelectItem>
                  <SelectItem value="60">60 minutes</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
