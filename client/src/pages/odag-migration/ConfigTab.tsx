import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  RefreshCw,
  Plus,
  Trash2,
  Play,
} from "lucide-react";
import type { OdagConfig } from "./types";
import { dataSourceTypes, useCases, refreshFrequencies, recordCounts } from "./data";

interface ConfigTabProps {
  odagConfigs: OdagConfig[];
  newConfig: Partial<OdagConfig>;
  isAnalyzing: boolean;
  onRunAnalysis: () => void;
  onAddConfig: () => void;
  onRemoveConfig: (id: string) => void;
  onNewConfigChange: (config: Partial<OdagConfig>) => void;
}

export function ConfigTab({
  odagConfigs,
  newConfig,
  isAnalyzing,
  onRunAnalysis,
  onAddConfig,
  onRemoveConfig,
  onNewConfigChange,
}: ConfigTabProps) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle data-testid="text-config-title">ODAG Configuration Inventory</CardTitle>
              <CardDescription>
                Add your existing ODAG configurations for migration analysis
              </CardDescription>
            </div>
            <Button onClick={onRunAnalysis} disabled={isAnalyzing || odagConfigs.length === 0} data-testid="button-run-analysis">
              {isAnalyzing ? (
                <>
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  Analyzing...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 mr-2" />
                  Analyze All
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Selection App</TableHead>
                  <TableHead>Template App</TableHead>
                  <TableHead>Data Source</TableHead>
                  <TableHead>Use Case</TableHead>
                  <TableHead>Row Threshold</TableHead>
                  <TableHead className="w-[80px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {odagConfigs.map((config) => (
                  <TableRow key={config.id} data-testid={`row-config-${config.id}`}>
                    <TableCell className="font-medium">{config.selectionAppName}</TableCell>
                    <TableCell>{config.templateAppName}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">
                        {dataSourceTypes.find(d => d.value === config.dataSourceType)?.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {useCases.find(u => u.value === config.primaryUseCase)?.label}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {config.minRowThreshold.toLocaleString()} - {config.maxRowThreshold.toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onRemoveConfig(config.id)}
                        data-testid={`button-delete-config-${config.id}`}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {odagConfigs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                      No ODAG configurations added. Use the form below to add configurations.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="h-5 w-5" />
            Add ODAG Configuration
          </CardTitle>
          <CardDescription>
            Enter the details of your ODAG selection and template apps
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="selectionAppName">Selection App Name</Label>
              <Input
                id="selectionAppName"
                placeholder="e.g., Sales Dashboard"
                value={newConfig.selectionAppName || ""}
                onChange={(e) => onNewConfigChange({ ...newConfig, selectionAppName: e.target.value })}
                data-testid="input-selection-app-name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="templateAppName">Template App Name</Label>
              <Input
                id="templateAppName"
                placeholder="e.g., Sales Detail Template"
                value={newConfig.templateAppName || ""}
                onChange={(e) => onNewConfigChange({ ...newConfig, templateAppName: e.target.value })}
                data-testid="input-template-app-name"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Data Source Type</Label>
              <Select
                value={newConfig.dataSourceType}
                onValueChange={(v) => onNewConfigChange({ ...newConfig, dataSourceType: v })}
              >
                <SelectTrigger data-testid="select-data-source-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {dataSourceTypes.map(t => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Primary Use Case</Label>
              <Select
                value={newConfig.primaryUseCase}
                onValueChange={(v) => onNewConfigChange({ ...newConfig, primaryUseCase: v })}
              >
                <SelectTrigger data-testid="select-use-case">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {useCases.map(u => (
                    <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Refresh Frequency</Label>
              <Select
                value={newConfig.refreshFrequency}
                onValueChange={(v) => onNewConfigChange({ ...newConfig, refreshFrequency: v })}
              >
                <SelectTrigger data-testid="select-refresh-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {refreshFrequencies.map(f => (
                    <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="minRowThreshold">Min Row Threshold</Label>
              <Input
                id="minRowThreshold"
                type="number"
                value={newConfig.minRowThreshold || ""}
                onChange={(e) => onNewConfigChange({ ...newConfig, minRowThreshold: parseInt(e.target.value) || 0 })}
                data-testid="input-min-row-threshold"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="maxRowThreshold">Max Row Threshold</Label>
              <Input
                id="maxRowThreshold"
                type="number"
                value={newConfig.maxRowThreshold || ""}
                onChange={(e) => onNewConfigChange({ ...newConfig, maxRowThreshold: parseInt(e.target.value) || 0 })}
                data-testid="input-max-row-threshold"
              />
            </div>
            <div className="space-y-2">
              <Label>Average Record Count</Label>
              <Select
                value={newConfig.averageRecordCount}
                onValueChange={(v) => onNewConfigChange({ ...newConfig, averageRecordCount: v })}
              >
                <SelectTrigger data-testid="select-record-count">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {recordCounts.map(r => (
                    <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="rowEstimationFormula">Row Estimation Formula (Optional)</Label>
            <Textarea
              id="rowEstimationFormula"
              placeholder="e.g., Count(DISTINCT CustomerID) * 50"
              value={newConfig.rowEstimationFormula || ""}
              onChange={(e) => onNewConfigChange({ ...newConfig, rowEstimationFormula: e.target.value })}
              className="resize-none"
              data-testid="input-row-estimation-formula"
            />
          </div>

          <Button onClick={onAddConfig} data-testid="button-add-config">
            <Plus className="h-4 w-4 mr-2" />
            Add Configuration
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
