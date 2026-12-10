import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { GatewayConfig, DataSourceEntry } from "./gateway-configuration/types";
import { WIZARD_STEPS, CONFIGURATION_TEMPLATES } from "./gateway-configuration/constants";
import { RequirementsStep } from "./gateway-configuration/RequirementsStep";
import { DataSourceInventoryStep } from "./gateway-configuration/DataSourceInventoryStep";
import { DataSourceConfigStep } from "./gateway-configuration/DataSourceConfigStep";
import { ClusterPlanningStep } from "./gateway-configuration/ClusterPlanningStep";
import { RefreshScheduleStep } from "./gateway-configuration/RefreshScheduleStep";
import { MonitoringStep } from "./gateway-configuration/MonitoringStep";
import { ReviewStep } from "./gateway-configuration/ReviewStep";

interface GatewaySavedState {
  currentStep: number;
  config: GatewayConfig;
}

/**
 * Task #286 — data-source passwords are NEVER persisted in tool state
 * (credential hygiene: tool state is a UI scratchpad, not a secrets store).
 * Everything else in the wizard config round-trips.
 */
function sanitizeGatewayState(s: GatewaySavedState): GatewaySavedState {
  return {
    ...s,
    config: {
      ...s.config,
      dataSources: (s.config?.dataSources ?? []).map((ds) => {
        const { password: _password, ...rest } = ds;
        return rest as DataSourceEntry;
      }),
    },
  };
}

export default function GatewayConfigurationGuide() {
  const { toast } = useToast();
  const [currentStep, setCurrentStep] = useState(1);
  const [config, setConfig] = useState<GatewayConfig>({
    gatewayType: null,
    gatewayName: "",
    description: "",
    dataSources: [],
    haEnabled: false,
    clusterName: "",
    clusterMembers: 1,
    clusterRegion: "us-east",
    loadBalancing: "round-robin",
    securityProtocol: "none",
    refreshSchedule: "daily",
    offPeakHoursStart: "22:00",
    offPeakHoursEnd: "06:00",
    staggeredRefresh: true,
    staggerIntervalMinutes: 15,
    refreshTimeout: 60,
    memoryLimit: 4096,
    concurrentRequests: 10,
    monitoring: {
      alertOnFailure: true,
      alertOnSlowRefresh: true,
      slowRefreshThresholdMinutes: 30,
      alertOnHighMemory: true,
      highMemoryThresholdPercent: 80,
      alertOnOffline: true,
      emailRecipients: "",
      webhookUrl: "",
      logRetentionDays: 30,
      performanceBaseline: false,
    },
  });
  const [showAddDataSource, setShowAddDataSource] = useState(false);
  const [newDataSource, setNewDataSource] = useState<Partial<DataSourceEntry>>({
    type: "sql_server",
    credentialType: "windows",
    privacyLevel: "organizational",
  });

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<GatewaySavedState>({
    toolKey: "gateway-configuration-guide",
    state: { currentStep, config },
    restore: (saved) => {
      if (typeof saved.currentStep === "number") {
        setCurrentStep(Math.min(Math.max(1, saved.currentStep), WIZARD_STEPS.length));
      }
      if (saved.config) {
        setConfig((prev) => ({
          ...prev,
          ...saved.config,
          monitoring: { ...prev.monitoring, ...(saved.config.monitoring ?? {}) },
        }));
      }
    },
    sanitize: sanitizeGatewayState,
  });

  const progress = (currentStep / WIZARD_STEPS.length) * 100;

  const handleNext = () => {
    if (currentStep < WIZARD_STEPS.length) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    }
  };

  const canProceed = () => {
    switch (currentStep) {
      case 1:
        return config.gatewayType !== null && config.gatewayName.trim() !== "";
      case 2:
        return true;
      case 3:
        return !config.haEnabled || (config.clusterName.trim() !== "" && config.clusterMembers >= 2);
      case 4:
        return true;
      case 5:
        return config.refreshSchedule !== "custom" || (config.customCron?.trim() ?? "") !== "";
      case 6:
        return true;
      default:
        return true;
    }
  };

  const addDataSource = () => {
    if (!newDataSource.name || !newDataSource.connectionString) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    const source: DataSourceEntry = {
      id: crypto.randomUUID(),
      name: newDataSource.name || "",
      type: newDataSource.type || "sql_server",
      connectionString: newDataSource.connectionString || "",
      credentialType: newDataSource.credentialType || "windows",
      privacyLevel: newDataSource.privacyLevel || "organizational",
      username: newDataSource.username,
      password: newDataSource.password,
    };
    setConfig({ ...config, dataSources: [...config.dataSources, source] });
    setNewDataSource({
      type: "sql_server",
      credentialType: "windows",
      privacyLevel: "organizational",
    });
    setShowAddDataSource(false);
    toast({ title: "Data source added successfully" });
  };

  const removeDataSource = (id: string) => {
    setConfig({
      ...config,
      dataSources: config.dataSources.filter((s) => s.id !== id),
    });
    toast({ title: "Data source removed" });
  };

  const applyTemplate = (template: typeof CONFIGURATION_TEMPLATES[0]) => {
    setConfig({
      ...config,
      ...template.config,
      gatewayName: config.gatewayName || `${template.name} Gateway`,
    });
    toast({ title: `Applied "${template.name}" template` });
  };

  const exportConfig = (format: "json" | "markdown") => {
    const timestamp = new Date().toISOString().split("T")[0];
    if (format === "json") {
      const content = JSON.stringify(config, null, 2);
      const blob = new Blob([content], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gateway-config-${timestamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const content = generateMarkdownDoc();
      const blob = new Blob([content], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gateway-config-${timestamp}.md`;
      a.click();
      URL.revokeObjectURL(url);
    }
    toast({ title: `Configuration exported as ${format.toUpperCase()}` });
  };

  const generateMarkdownDoc = () => {
    return `# Gateway Configuration Documentation

## Overview
- **Gateway Name:** ${config.gatewayName}
- **Gateway Type:** ${config.gatewayType === "standard" ? "Standard (Enterprise)" : "Personal"}
- **Description:** ${config.description || "N/A"}
- **Generated:** ${new Date().toLocaleString()}

## Data Sources (${config.dataSources.length})
${config.dataSources.map((ds) => `
### ${ds.name}
- **Type:** ${ds.type}
- **Credential Type:** ${ds.credentialType}
- **Privacy Level:** ${ds.privacyLevel}
- **Connection String:** \`${ds.connectionString}\`
`).join("\n")}

## High Availability
- **HA Enabled:** ${config.haEnabled ? "Yes" : "No"}
${config.haEnabled ? `- **Cluster Name:** ${config.clusterName}
- **Cluster Members:** ${config.clusterMembers}
- **Load Balancing:** ${config.loadBalancing}` : ""}

## Security Configuration
- **Protocol:** ${config.securityProtocol}
${config.securityProtocol === "kerberos" ? `- **Kerberos Realm:** ${config.kerberosRealm}` : ""}
${config.securityProtocol === "saml" ? `- **SAML IdP:** ${config.samlIdp}` : ""}
${config.securityProtocol === "oauth" ? `- **OAuth Tenant ID:** ${config.oauthTenantId}` : ""}

## Refresh Schedule
- **Schedule:** ${config.refreshSchedule}
${config.refreshSchedule === "custom" ? `- **Cron Expression:** ${config.customCron}` : ""}
- **Timeout:** ${config.refreshTimeout} minutes
- **Memory Limit:** ${config.memoryLimit} MB
- **Concurrent Requests:** ${config.concurrentRequests}

---
*Generated by VizShift Gateway Configuration Guide*
`;
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(JSON.stringify(config, null, 2));
    toast({ title: "Configuration copied to clipboard" });
  };

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return <RequirementsStep config={config} setConfig={setConfig} />;
      case 2:
        return (
          <DataSourceInventoryStep
            config={config}
            setConfig={setConfig}
            showAddDataSource={showAddDataSource}
            setShowAddDataSource={setShowAddDataSource}
            newDataSource={newDataSource}
            setNewDataSource={setNewDataSource}
            addDataSource={addDataSource}
            removeDataSource={removeDataSource}
            applyTemplate={applyTemplate}
          />
        );
      case 3:
        return <ClusterPlanningStep config={config} setConfig={setConfig} />;
      case 4:
        return <DataSourceConfigStep />;
      case 5:
        return <RefreshScheduleStep config={config} setConfig={setConfig} />;
      case 6:
        return <MonitoringStep config={config} setConfig={setConfig} />;
      case 7:
        return <ReviewStep config={config} exportConfig={exportConfig} copyToClipboard={copyToClipboard} />;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Gateway Configuration Guide</h1>
          <p className="text-muted-foreground">
            Configure on-premises data gateway for Power BI data refresh
          </p>
        </div>
        <div className="flex items-center gap-3">
          <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
          <Badge variant="outline" className="text-lg px-4 py-1">
            Step {currentStep} of {WIZARD_STEPS.length}
          </Badge>
        </div>
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Configuration Progress</span>
            <span className="text-sm text-muted-foreground">{Math.round(progress)}%</span>
          </div>
          <Progress value={progress} className="h-2" />
          <div className="flex justify-between mt-4 overflow-x-auto">
            {WIZARD_STEPS.map((step) => {
              const Icon = step.icon;
              const isActive = step.id === currentStep;
              const isComplete = step.id < currentStep;
              return (
                <button
                  key={step.id}
                  onClick={() => setCurrentStep(step.id)}
                  className={`flex flex-col items-center gap-1 min-w-[80px] p-2 rounded-lg transition-colors ${
                    isActive ? "bg-primary/10" : "hover:bg-muted"
                  }`}
                  data-testid={`step-${step.id}`}
                >
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-full ${
                      isComplete
                        ? "bg-green-100 dark:bg-green-900/30"
                        : isActive
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted"
                    }`}
                  >
                    {isComplete ? (
                      <CheckCircle className="h-5 w-5 text-green-600" />
                    ) : (
                      <Icon className={`h-5 w-5 ${isActive ? "" : "text-muted-foreground"}`} />
                    )}
                  </div>
                  <span className={`text-xs text-center ${isActive ? "font-medium" : "text-muted-foreground"}`}>
                    {step.title}
                  </span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {renderStep()}

      <div className="flex justify-between">
        <Button
          variant="outline"
          onClick={handleBack}
          disabled={currentStep === 1}
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <Button
          onClick={handleNext}
          disabled={!canProceed()}
          data-testid="button-next"
        >
          {currentStep === WIZARD_STEPS.length ? "Complete" : "Next"}
          <ArrowRight className="h-4 w-4 ml-2" />
        </Button>
      </div>
    </div>
  );
}
