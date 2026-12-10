export interface FeatureComparison {
  category: string;
  feature: string;
  qlikCatalog: string;
  purview: string;
  powerBI: string;
  qlikParity: number;
  purviewParity: number;
  powerBIParity: number;
  migrationComplexity: "low" | "medium" | "high";
  notes: string;
}

export interface EntityMapping {
  qlikEntity: string;
  purviewType: string;
  powerBIType: string;
  description: string;
  automatable: boolean;
  notes: string;
}

export interface ExportStep {
  step: number;
  title: string;
  description: string;
  endpoint?: string;
  format?: string;
  codeExample?: string;
}

export interface IntegrationPattern {
  name: string;
  description: string;
  useCase: string;
  complexity: "low" | "medium" | "high";
  codeExample: string;
}

export interface GovernancePolicy {
  qlikPolicy: string;
  purviewEquivalent: string;
  powerBIEquivalent: string;
  migrationPath: string;
  complexity: "low" | "medium" | "high";
}

export interface StewardshipRole {
  qlikRole: string;
  purviewRole: string;
  powerBIRole: string;
  responsibilities: string[];
  migrationNotes: string;
}

export interface CertificationWorkflow {
  name: string;
  description: string;
  qlikProcess: string;
  purviewProcess: string;
  powerBIProcess: string;
  steps: string[];
}

export interface ComplianceItem {
  regulation: string;
  qlikFeatures: string[];
  purviewFeatures: string[];
  powerBIFeatures: string[];
  gapAnalysis: string;
  priority: "critical" | "high" | "medium" | "low";
}
