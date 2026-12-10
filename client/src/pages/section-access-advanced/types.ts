export interface EdgeCasePattern {
  id: string;
  name: string;
  category: "inline-security" | "multi-level" | "omit-reduction" | "dynamic-resolution" | "initial-reduction";
  complexity: 1 | 2 | 3 | 4 | 5;
  qlikCode: string;
  powerBiRls: string;
  description: string;
  pitfalls: string[];
  useCase: string;
}

export interface AnalysisResult {
  patterns: string[];
  complexity: number;
  edgeCases: string[];
  suggestions: string[];
  rlsApproach: string;
}

export interface RlsRule {
  id: string;
  tableName: string;
  filterExpression: string;
  usernameField: string;
  isActive: boolean;
}

export interface TestCase {
  id: string;
  name: string;
  description: string;
  category: string;
  steps: string[];
  expectedResult: string;
  status: "pending" | "passed" | "failed";
}
