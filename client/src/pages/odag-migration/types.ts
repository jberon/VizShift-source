export interface OdagConfig {
  id: string;
  selectionAppName: string;
  templateAppName: string;
  dataSourceType: string;
  rowEstimationFormula: string;
  minRowThreshold: number;
  maxRowThreshold: number;
  primaryUseCase: string;
  refreshFrequency: string;
  averageRecordCount: string;
}

export interface MigrationRecommendation {
  odagConfig: OdagConfig;
  recommendedPattern: string;
  primaryStrategy: string;
  secondaryStrategies: string[];
  effortEstimate: "Low" | "Medium" | "High" | "Very High";
  effortDays: number;
  considerations: string[];
  implementationSteps: string[];
}
