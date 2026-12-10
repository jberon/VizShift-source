import { useState, useEffect } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { downloadTextFile } from "@/lib/exportUtils";
import {
  Info,
  Settings,
  Layers,
  Target,
  BookOpen,
} from "lucide-react";
import type { OdagConfig, MigrationRecommendation } from "./odag-migration/types";
import {
  sampleOdagConfigs,
  dataSourceTypes,
  useCases,
  refreshFrequencies,
  generateMigrationRecommendation,
} from "./odag-migration/data";
import { OverviewTab } from "./odag-migration/OverviewTab";
import { ConfigTab } from "./odag-migration/ConfigTab";
import { PatternsTab } from "./odag-migration/PatternsTab";
import { RecommendationsTab } from "./odag-migration/RecommendationsTab";
import { ScenariosTab } from "./odag-migration/ScenariosTab";

interface OdagPlannerSavedState {
  odagConfigs: OdagConfig[];
  recommendations: MigrationRecommendation[];
}

/**
 * Task #286 — sample ODAG fixtures are NEVER persisted as user data (honesty
 * policy). Stripping is unconditional: isDemoMode arrives async, so a save
 * racing the demo toggle can't leak fixture rows.
 */
function sanitizeOdagPlannerState(s: OdagPlannerSavedState): OdagPlannerSavedState {
  return {
    odagConfigs: (s.odagConfigs ?? []).filter(
      (c) => !sampleOdagConfigs.some((d) => d.id === c.id),
    ),
    recommendations: (s.recommendations ?? []).filter(
      (r) => !sampleOdagConfigs.some((d) => d.id === r.odagConfig?.id),
    ),
  };
}

export default function OdagMigrationPlanner() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [odagConfigs, setOdagConfigs] = useState<OdagConfig[]>([]);
  const [recommendations, setRecommendations] = useState<MigrationRecommendation[]>([]);

  useEffect(() => {
    if (isDemoMode) {
      setOdagConfigs((prev) => (prev.length === 0 ? sampleOdagConfigs : prev));
    }
  }, [isDemoMode]);

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<OdagPlannerSavedState>({
    toolKey: "odag-migration-planner",
    state: { odagConfigs, recommendations },
    restore: (saved) => {
      if (saved.odagConfigs?.length) setOdagConfigs(saved.odagConfigs);
      if (saved.recommendations?.length) setRecommendations(saved.recommendations);
    },
    sanitize: sanitizeOdagPlannerState,
  });
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [newConfig, setNewConfig] = useState<Partial<OdagConfig>>({
    dataSourceType: "sql_server",
    primaryUseCase: "large_dataset_exploration",
    refreshFrequency: "daily",
    averageRecordCount: "1m_10m",
    minRowThreshold: 1000,
    maxRowThreshold: 500000,
  });

  const runAnalysis = () => {
    setIsAnalyzing(true);
    setTimeout(() => {
      const results = odagConfigs.map(config => generateMigrationRecommendation(config));
      setRecommendations(results);
      setIsAnalyzing(false);
      toast({ title: "Analysis Complete", description: `Generated recommendations for ${results.length} ODAG configurations` });
    }, 1500);
  };

  const addConfig = () => {
    if (!newConfig.selectionAppName || !newConfig.templateAppName) {
      toast({ title: "Required fields missing", description: "Please provide app names", variant: "destructive" });
      return;
    }
    const config: OdagConfig = {
      id: Date.now().toString(),
      selectionAppName: newConfig.selectionAppName || "",
      templateAppName: newConfig.templateAppName || "",
      dataSourceType: newConfig.dataSourceType || "sql_server",
      rowEstimationFormula: newConfig.rowEstimationFormula || "",
      minRowThreshold: newConfig.minRowThreshold || 1000,
      maxRowThreshold: newConfig.maxRowThreshold || 500000,
      primaryUseCase: newConfig.primaryUseCase || "large_dataset_exploration",
      refreshFrequency: newConfig.refreshFrequency || "daily",
      averageRecordCount: newConfig.averageRecordCount || "1m_10m",
    };
    setOdagConfigs([...odagConfigs, config]);
    setNewConfig({
      dataSourceType: "sql_server",
      primaryUseCase: "large_dataset_exploration",
      refreshFrequency: "daily",
      averageRecordCount: "1m_10m",
      minRowThreshold: 1000,
      maxRowThreshold: 500000,
    });
    toast({ title: "ODAG configuration added" });
  };

  const removeConfig = (id: string) => {
    setOdagConfigs(odagConfigs.filter(c => c.id !== id));
    toast({ title: "Configuration removed" });
  };

  const totalDays = recommendations.reduce((sum, r) => sum + r.effortDays, 0);

  const exportMigrationPlan = () => {
    if (recommendations.length === 0) {
      toast({ title: "No recommendations to export", description: "Run analysis first", variant: "destructive" });
      return;
    }

    const content = `# ODAG Migration Plan
Generated: ${new Date().toLocaleDateString()}

## Executive Summary

This document outlines the migration strategy for transitioning Qlik ODAG (On-Demand App Generation) patterns to Microsoft Power BI equivalent patterns.

**Total ODAG Configurations Analyzed:** ${recommendations.length}
**Estimated Total Migration Effort:** ${totalDays} days

### Effort Distribution
- Low Effort: ${recommendations.filter(r => r.effortEstimate === "Low").length} configurations
- Medium Effort: ${recommendations.filter(r => r.effortEstimate === "Medium").length} configurations
- High Effort: ${recommendations.filter(r => r.effortEstimate === "High").length} configurations
- Very High Effort: ${recommendations.filter(r => r.effortEstimate === "Very High").length} configurations

---

## What is ODAG?

On-Demand App Generation (ODAG) is a Qlik Sense feature that allows users to:
- Make selections in a "Selection App" to filter data
- Generate a "Template App" populated with only the selected data subset
- Handle large data volumes by loading only relevant data on demand
- Provide detailed analysis capabilities without loading entire datasets

### Power BI Equivalents

| ODAG Feature | Power BI Equivalent |
|-------------|---------------------|
| Selection App | Summary Dashboard with Aggregations |
| Template App | Drill-through Pages / DirectQuery Reports |
| Row Estimation | Query Folding + Aggregation Tables |
| On-Demand Generation | DirectQuery / Paginated Reports |

---

## Detailed Migration Recommendations

${recommendations.map((rec, idx) => `
### ${idx + 1}. ${rec.odagConfig.selectionAppName} → ${rec.odagConfig.templateAppName}

**Current Configuration:**
- Data Source: ${dataSourceTypes.find(d => d.value === rec.odagConfig.dataSourceType)?.label}
- Use Case: ${useCases.find(u => u.value === rec.odagConfig.primaryUseCase)?.label}
- Row Threshold: ${rec.odagConfig.minRowThreshold.toLocaleString()} - ${rec.odagConfig.maxRowThreshold.toLocaleString()}
- Refresh: ${refreshFrequencies.find(f => f.value === rec.odagConfig.refreshFrequency)?.label}

**Recommended Pattern:** ${rec.primaryStrategy}

**Alternative Patterns:** ${rec.secondaryStrategies.join(", ")}

**Effort Estimate:** ${rec.effortEstimate} (~${rec.effortDays} days)

**Key Considerations:**
${rec.considerations.map(c => `- ${c}`).join('\n')}

**Implementation Steps:**
${rec.implementationSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

---
`).join('\n')}

## Architecture Patterns

### Pattern 1: DirectQuery + Aggregations
Best for: Large dataset exploration with real-time requirements

\`\`\`
[Source Database]
       │
       ▼
[Aggregation Tables] ←── [Power BI Aggregations]
       │                         │
       ▼                         ▼
[DirectQuery Connection] ──► [Power BI Report]
                                  │
                                  ▼
                           [Drill-through Pages]
\`\`\`

### Pattern 2: Composite Models
Best for: Mixed workloads with varying freshness requirements

\`\`\`
[Dimension Tables] ──► [Import Mode]
                              │
                              ▼
                       [Power BI Model]
                              ▲
                              │
[Fact Tables] ──────► [DirectQuery Mode]
\`\`\`

### Pattern 3: Paginated Reports
Best for: Large data export scenarios

\`\`\`
[Selection Interface] ──► [Parameter Values]
                                  │
                                  ▼
                         [Paginated Report]
                                  │
                                  ▼
                          [Export to Excel/PDF]
\`\`\`

---

## Performance Considerations

### Query Folding
- Ensure transformations fold back to the source database
- Avoid Power Query steps that break folding
- Monitor query plans for optimal execution

### Gateway Requirements
- On-premises data sources require On-premises Data Gateway
- Size gateway appropriately for expected query volume
- Consider gateway clustering for high availability

### Caching Strategies
- Use Import mode for slowly changing dimensions
- Configure automatic aggregation for common query patterns
- Consider Premium capacity features for enhanced caching

---

## Migration Timeline

| Phase | Duration | Activities |
|-------|----------|------------|
| Discovery | 1 week | Document all ODAG configurations, usage patterns |
| Design | 1-2 weeks | Design Power BI patterns for each use case |
| Development | ${Math.ceil(totalDays * 0.6)} days | Build reports and configure connections |
| Testing | ${Math.ceil(totalDays * 0.25)} days | Validate data accuracy and performance |
| Deployment | ${Math.ceil(totalDays * 0.15)} days | Deploy to production and train users |

**Total Estimated Duration:** ${Math.ceil(totalDays * 1.2)} days (including buffer)

---

*Generated by VizShift Enterprise ODAG Migration Planner*
`;

    downloadTextFile(content, `odag-migration-plan-${new Date().toISOString().split('T')[0]}.md`, "text/markdown");
    toast({ title: "Migration plan exported", description: "Markdown file downloaded" });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
            ODAG Migration Planner
          </h1>
          <p className="text-muted-foreground" data-testid="text-page-description">
            Plan migration of Qlik On-Demand App Generation (ODAG) patterns to Power BI DirectQuery strategies.
          </p>
        </div>
        <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
      </div>

      <Tabs defaultValue="overview" className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="overview" data-testid="tab-overview">
            <Info className="h-4 w-4 mr-2" />
            What is ODAG
          </TabsTrigger>
          <TabsTrigger value="config" data-testid="tab-config">
            <Settings className="h-4 w-4 mr-2" />
            ODAG Configurations
          </TabsTrigger>
          <TabsTrigger value="patterns" data-testid="tab-patterns">
            <Layers className="h-4 w-4 mr-2" />
            Power BI Patterns
          </TabsTrigger>
          <TabsTrigger value="recommendations" data-testid="tab-recommendations">
            <Target className="h-4 w-4 mr-2" />
            Recommendations
          </TabsTrigger>
          <TabsTrigger value="scenarios" data-testid="tab-scenarios">
            <BookOpen className="h-4 w-4 mr-2" />
            Sample Scenarios
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <OverviewTab />
        </TabsContent>

        <TabsContent value="config" className="space-y-6">
          <ConfigTab
            odagConfigs={odagConfigs}
            newConfig={newConfig}
            isAnalyzing={isAnalyzing}
            onRunAnalysis={runAnalysis}
            onAddConfig={addConfig}
            onRemoveConfig={removeConfig}
            onNewConfigChange={setNewConfig}
          />
        </TabsContent>

        <TabsContent value="patterns" className="space-y-6">
          <PatternsTab />
        </TabsContent>

        <TabsContent value="recommendations" className="space-y-6">
          <RecommendationsTab
            recommendations={recommendations}
            totalDays={totalDays}
            onExportPlan={exportMigrationPlan}
          />
        </TabsContent>

        <TabsContent value="scenarios" className="space-y-6">
          <ScenariosTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
