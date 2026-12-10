export interface DashboardSummary {
  id: string;
  name: string;
  department: string;
  owner: string;
  lastAccessed: string;
  viewCount: number;
  dataSourceCount: number;
  expressionCount: number;
  fileSize: string;
}

export type DuplicateMatchType = "exact" | "near_duplicate" | "similar_structure";
export type DuplicateRecommendation = "keep_primary" | "merge" | "review_needed";

export interface DuplicateGroup {
  id: string;
  primaryDashboard: DashboardSummary;
  duplicates: DashboardSummary[];
  similarityScore: number;
  matchType: DuplicateMatchType;
  recommendation: DuplicateRecommendation;
  potentialSavings: {
    storage: string;
    maintenance: string;
  };
}

export interface DuplicateDetectionReport {
  groups: DuplicateGroup[];
  totalGroups: number;
  totalDuplicateDashboards: number;
  totalPotentialStorageBytes: number;
  totalPotentialMaintenanceHours: number;
  generatedAt: string;
}

// ── Data quality analyzer ─────────────────────────────────────────────
export type QualitySeverity = "critical" | "warning" | "info";
export type ValidationStatus = "passed" | "failed" | "warning";

export interface DataQualitySource {
  id: string;
  name: string;
  type: string;
  connection: string;
  tables: number;
  lastRefresh: string;
  qualityScore: number;
}

export interface DataQualityIssue {
  id: string;
  sourceId: string;
  sourceName: string;
  table: string;
  column: string;
  issue: string;
  severity: QualitySeverity;
  affectedRows: number;
  recommendation: string;
}

export interface DataQualityValidationRule {
  id: string;
  name: string;
  description: string;
  category: string;
  status: ValidationStatus;
  details: string;
}

export interface DataQualityReport {
  sources: DataQualitySource[];
  issues: DataQualityIssue[];
  validationRules: DataQualityValidationRule[];
  overallScore: number;
  criticalIssues: number;
  warningIssues: number;
  infoIssues: number;
  generatedAt: string;
}

// ── Change-impact analysis ────────────────────────────────────────────
export type ImpactLevel = "high" | "medium" | "low";
export type ChangeType = "replaced" | "modified" | "new" | "retired";
export type Complexity = "high" | "medium" | "low";
export type TrainingPriority = "critical" | "high" | "medium" | "low";

export interface ImpactedDepartment {
  id: string;
  name: string;
  totalUsers: number;
  impactedUsers: number;
  reportCount: number;
  impactLevel: ImpactLevel;
  keyStakeholder: string;
  trainingNeeded: string[];
}

export interface ProcessImpact {
  id: string;
  process: string;
  department: string;
  currentSystem: string;
  changeType: ChangeType;
  complexity: Complexity;
  downtime: string;
  dependencies: string[];
}

export interface TrainingNeed {
  role: string;
  users: number;
  courses: string[];
  estimatedHours: number;
  priority: TrainingPriority;
  deadline: string;
}

export interface ChangeImpactReport {
  departments: ImpactedDepartment[];
  processImpacts: ProcessImpact[];
  trainingNeeds: TrainingNeed[];
  totalUsers: number;
  impactedUsers: number;
  totalReports: number;
  totalTrainingHours: number;
  generatedAt: string;
}

// ── Circular-reference analyzer (script tool) ─────────────────────────
export interface TableRelationship {
  from: string;
  to: string;
  key: string;
}

export type CycleSeverity = "critical" | "high" | "medium" | "low";

export interface DetectedCycle {
  tables: string[];
  keys: string[];
  severity: CycleSeverity;
  description: string;
}

export type ResolutionType = "qualify" | "composite" | "restructure" | "drop";

export interface ResolutionStrategy {
  type: ResolutionType;
  title: string;
  description: string;
  example: string;
  affectedTables: string[];
}

export interface CircularReferenceAnalysis {
  relationships: TableRelationship[];
  cycles: DetectedCycle[];
  resolutionStrategies: ResolutionStrategy[];
  totalTables: number;
  totalRelationships: number;
  /** Conservative parser/model-inference findings requiring analyst review. */
  diagnostics?: ScriptAnalysisDiagnostic[];
  truncated?: boolean;
  parserVersion?: string;
}

export interface ScriptAnalysisDiagnostic {
  code: string;
  message: string;
  table?: string;
  field?: string;
  requiresManualReview: true;
}

// ── Synthetic-key detector (script tool) ──────────────────────────────
export interface ScriptTableDefinition {
  name: string;
  fields: string[];
}

export interface SyntheticKeyIssue {
  id: string;
  tables: [string, string];
  sharedFields: string[];
  syntheticKeyName: string;
  severity: "critical" | "warning" | "info";
  impact: string;
  resolution: string;
  starSchemaRecommendation: string;
}

export interface SyntheticKeyAnalysis {
  issues: SyntheticKeyIssue[];
  tables: ScriptTableDefinition[];
  summary: {
    totalTables: number;
    totalSyntheticKeys: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
  };
  diagnostics?: ScriptAnalysisDiagnostic[];
  truncated?: boolean;
  parserVersion?: string;
}

// ── Set Analysis → DAX converter (script tool) ────────────────────────
export interface SetAnalysisStep {
  step: number;
  description: string;
  before: string;
  after: string;
}

export interface SetAnalysisConversion {
  dax: string;
  steps: SetAnalysisStep[];
  warnings: string[];
  patternsUsed: string[];
  /**
   * Honest confidence for this conversion. Mirrors the honesty clamp in
   * `server/services/conversionEngine.ts` (the other Qlik→DAX engine): a
   * result that requires manual review MUST NEVER surface at or above the
   * "high" threshold (score >= 85 / level "high"), so the interactive
   * converter can't lull a reviewer into trusting a partial / placeholder /
   * needs-verification translation.
   */
  confidence: {
    level: "high" | "medium" | "low";
    score: number;
  };
}

// ── Variable converter (script tool) ──────────────────────────────────
export interface QlikVariableInput {
  name: string;
  definition: string;
  type: string;
  usagePattern: string;
}

export interface VariableConversion {
  originalName: string;
  originalDefinition: string;
  variableType: string;
  powerBIApproach: string;
  daxCode: string;
  notes: string[];
  warnings: string[];
  dependencies: string[];
  category: string;
}

export interface VariableBatchConversion {
  results: VariableConversion[];
  parsedCount: number;
}

// ── Preceding-load flattener (script tool) ────────────────────────────
export interface FlatteningStep {
  step: number;
  level: number;
  description: string;
  fields: string[];
  transformations: string[];
}

export interface PrecedingLoadFlattening {
  powerQuery: string;
  sql: string;
  dax: string;
  steps: FlatteningStep[];
  warnings: string[];
  loadCount: number;
}

// ── Wave 4: ETL / Mapping / Calendar converters ──────────────────────
export interface EtlConversionResult {
  sql: string;
  dbt: string;
  warnings: string[];
  mappings: { qlik: string; sql: string; notes: string }[];
  targetDialect: string;
}

export interface MappingConversionStep {
  step: number;
  description: string;
  before: string;
  after: string;
}

export interface MappingConversionResult {
  powerQuery: string;
  dax: string;
  steps: MappingConversionStep[];
  warnings: string[];
  patternsUsed: string[];
}

export interface CalendarConfig {
  startDate: string;
  endDate: string;
  fiscalYearStartMonth: number;
  includeIsoWeek: boolean;
  includeQuarter: boolean;
  includeFiscalFields: boolean;
  includeWeekday: boolean;
  weekStartsOn: "sunday" | "monday";
  outputFormat: "dax" | "powerquery" | "calendarauto";
}

export interface CalendarConversionResult {
  output: string;
  fields: string[];
  warnings: string[];
  patternsRecognized: string[];
}

// ── Wave 5: Binary Load / Alternate States / Calculation Groups ───────
export interface BinaryLoadDependency {
  id: string;
  type: "binary" | "include" | "must_include";
  path: string;
  rawStatement: string;
  lineNumber: number;
  resolved: boolean;
}

export interface BinaryLoadParseResult {
  dependencies: BinaryLoadDependency[];
  summary: {
    totalBinary: number;
    totalInclude: number;
    totalMustInclude: number;
    circularRefs: string[];
  };
  warnings: string[];
}

export type AlternateStateUseCase =
  | "period_comparison"
  | "scenario_analysis"
  | "independent_filtering"
  | "custom";

export interface AlternateStateDefinitionInput {
  id: string;
  stateName: string;
  associatedObjects: string;
  expressions: string;
  purpose: string;
  useCase: AlternateStateUseCase;
}

export interface AlternateStateRecommendation {
  stateId: string;
  stateName: string;
  useCase: AlternateStateUseCase;
  pattern: string;
  complexity: "low" | "medium" | "high";
  description: string;
  daxCode: string;
}

export interface AlternateStateRecommendationsResult {
  recommendations: AlternateStateRecommendation[];
  migrationGuide: string;
  summary: {
    total: number;
    low: number;
    medium: number;
    high: number;
  };
}

export interface CalculationItemInput {
  id: string;
  name: string;
  ordinal: number;
  expression: string;
  description: string;
  enabled: boolean;
}

export interface CalculationGroupInput {
  id: string;
  name: string;
  description: string;
  precedence: number;
  items: CalculationItemInput[];
}

export interface CalculationGroupsBuildResult {
  dax: string;
  bim: unknown;
  summary: {
    totalGroups: number;
    totalItems: number;
    enabledItems: number;
  };
  warnings: string[];
}

// ── Wave 6: QVD Optimization / Schema / Parquet ───────────────────────
export type QvdOptimizationSeverity = "high" | "medium" | "low";

export interface QvdOptimizationIssue {
  id: string;
  pattern: string;
  line: number;
  code: string;
  severity: QvdOptimizationSeverity;
  impact: string;
  pbiRecommendation: string;
}

export interface QvdOptimizationResult {
  score: number;
  issues: QvdOptimizationIssue[];
  summary: {
    optimizedLoads: number;
    nonOptimizedLoads: number;
    residentLoads: number;
    applyMapCount: number;
    concatenateCount: number;
    whereClauseCount: number;
    fieldRenames: number;
    totalLines: number;
  };
}

export interface QvdSchemaField {
  name: string;
  type: string;
  byteWidth: number;
  fixPointDecimals: number;
  tags: string[];
  format?: string;
  powerBiType: string;
  powerBiNotes: string;
}

export interface QvdSchemaResult {
  tableName: string;
  rowCount: number;
  createdAt: string;
  creator: string;
  sourceFile: string;
  fields: QvdSchemaField[];
  warnings: string[];
  powerQueryM: string;
}

export interface QvdSchemaExtractResult {
  schemas: QvdSchemaResult[];
  totals: {
    tables: number;
    fields: number;
    records: number;
  };
  warnings: string[];
}

export interface QvdParquetFileInput {
  id: string;
  name: string;
  sizeBytes: number;
  rows: number;
  columns: number;
}

export type QvdParquetOutputFormat = "parquet" | "delta" | "csv";
export type QvdParquetCompression = "snappy" | "gzip" | "zstd" | "none";
export type QvdParquetDestination = "local" | "azure" | "aws" | "fabric";

export interface QvdParquetConfig {
  outputFormat: QvdParquetOutputFormat;
  compression: QvdParquetCompression;
  partitionBy: string[];
  destination: QvdParquetDestination;
}

export interface QvdParquetFilePlan {
  id: string;
  name: string;
  inputBytes: number;
  estimatedOutputBytes: number;
  compressionRatio: number;
  destinationPath: string;
}

export interface QvdParquetPlanResult {
  plan: QvdParquetFilePlan[];
  totals: {
    fileCount: number;
    inputBytes: number;
    outputBytes: number;
    savingsBytes: number;
    savingsPercent: number;
  };
  scriptSnippets: {
    python: string;
    spark: string;
    fabric: string;
  };
  warnings: string[];
}

// ── Wave 7: NPrinting → Paginated Reports converter ───────────────────
export type NPrintingSupportLevel = "full" | "partial" | "unsupported";
export type NPrintingReportType = "Excel" | "Word" | "PowerPoint" | "PixelPerfect" | "HTML" | "";

export interface NPrintingFeatureMapping {
  nprintingFeature: string;
  paginatedEquivalent: string;
  supportLevel: NPrintingSupportLevel;
  notes: string;
  category: string;
}

export interface NPrintingConvertResult {
  templateName: string;
  reportType: NPrintingReportType;
  compatibilityScore: number;
  fullySupportedFeatures: string[];
  partiallySupportedFeatures: { feature: string; workaround: string }[];
  unsupportedFeatures: string[];
  unrecognizedFeatures: string[];
  migrationSteps: string[];
  manualInterventions: string[];
  alternativeApproaches: string[];
  featureBreakdown: { full: number; partial: number; unsupported: number; unknown: number };
}

// ── Wave 7: Extension → Power BI custom-visual mapper ─────────────────
export type ExtensionMigrationComplexity = "easy" | "medium" | "hard";
export type ExtensionVisualType = "native" | "appsource" | "custom";

export interface ExtensionPowerBiVisual {
  name: string;
  vendor: string;
  type: ExtensionVisualType;
  matchScore: number;
  features: string[];
  limitations?: string[];
  url?: string;
}

export interface ExtensionMappingEntry {
  qlikName: string;
  matched: boolean;
  category?: string;
  migrationComplexity: ExtensionMigrationComplexity;
  notes: string;
  alternatives: ExtensionPowerBiVisual[];
}

export interface ExtensionMapResult {
  mappings: ExtensionMappingEntry[];
  summary: {
    total: number;
    matched: number;
    unmatched: number;
    easyCount: number;
    mediumCount: number;
    hardCount: number;
    avgMatchScore: number;
  };
  warnings: string[];
}

// ── Wave 7: QMC scheduler → Power BI / Fabric schedule translator ─────
export type QmcMigrationTarget =
  | "Dataset Refresh"
  | "Dataflow Refresh"
  | "Azure Function"
  | "Logic Apps"
  | "ADF Pipeline"
  | "Azure AD Sync"
  | "Power BI Admin API"
  | "Manual Review";

export interface QmcSchedulerTranslateInput {
  cron: string;
  sourceTimezone?: string;
  targetTimezone?: string;
  triggerType?: "reload" | "external" | "usersync";
}

export interface QmcSchedulerTimezoneShift {
  sourceOffset: number;
  targetOffset: number;
  deltaHours: number;
  shiftedCron: string;
  shiftedDescription: string;
}

export interface QmcSchedulerTranslateResult {
  valid: boolean;
  cronDescription: string;
  powerBiSchedule: string;
  refreshesPerDay: number;
  note: string;
  timezoneShift?: QmcSchedulerTimezoneShift;
  warnings: string[];
  recommendation: {
    target: QmcMigrationTarget;
    rationale: string;
    sampleCode: string;
  };
}

// ── Wave 8: GeoAnalytics converter ───────────────────────────────────
export type GeoSourceFormat = "wkt" | "geojson" | "latlong";

export interface GeoLayerRecommendation {
  qlikLayer: string;
  powerBiEquivalent: string;
  alternativeOptions: string[];
  featureParity: number;
  gaps: string[];
  workarounds: string[];
  notes: string;
}

export interface GeoSpatialFunctionMapping {
  qlikFunction: string;
  daxEquivalent: string;
  powerQueryEquivalent: string;
  thirdPartyOption: string;
  complexity: "Low" | "Medium" | "High";
  notes: string;
}

export interface GeoAnalyticsConvertResult {
  sourceFormat: GeoSourceFormat;
  targetFormat: string;
  convertedData: string;
  detectedGeometryTypes: string[];
  warnings: string[];
  layerRecommendations: GeoLayerRecommendation[];
  spatialFunctionMappings: GeoSpatialFunctionMapping[];
  summary: {
    totalGeometries: number;
    pointCount: number;
    lineCount: number;
    polygonCount: number;
    featureParityAvg: number;
  };
}

// ── Wave 8: QMC Security Rules → Power BI ────────────────────────────
export type QmcRuleCategory =
  | "stream"
  | "hub"
  | "custom_property"
  | "license"
  | "content_library"
  | "data_connection"
  | "load_balancing";

export type QmcRuleAction =
  | "read"
  | "create"
  | "update"
  | "delete"
  | "export"
  | "publish"
  | "change_owner"
  | "change_role";

export interface QmcSecurityRuleInput {
  id?: string;
  name: string;
  category: QmcRuleCategory;
  resourceFilter: string;
  conditions: {
    userAttribute?: string;
    group?: string;
    customProperty?: string;
    value?: string;
  }[];
  actions: QmcRuleAction[];
  status?: "enabled" | "disabled";
  description?: string;
}

export interface WorkspaceRoleAssignment {
  ruleId: string;
  ruleName: string;
  workspaceName: string;
  recommendedRole: "Admin" | "Member" | "Contributor" | "Viewer";
  principal: string;
  rationale: string;
  mappingStatus: "direct" | "manual" | "no_equivalent" | "gap";
}

export interface QmcSecurityRulesTranslateResult {
  workspaceMappings: WorkspaceRoleAssignment[];
  rlsRecommendations: { ruleId: string; ruleName: string; daxFilter: string; targetTable: string }[];
  gapAnalysis: { ruleId: string; ruleName: string; reason: string; severity: "low" | "medium" | "high" }[];
  complianceProgress: { category: string; total: number; addressed: number; percent: number }[];
  summary: {
    totalRules: number;
    enabledRules: number;
    directMappings: number;
    manualMappings: number;
    gaps: number;
    workspacesNeeded: number;
  };
}

// ── Wave 8: Sensitivity Labels mapper ────────────────────────────────
export type SensitivityIndustry = "healthcare" | "finance" | "general";

export interface SensitivityProtectionSettings {
  encryption: boolean;
  watermark: boolean;
  preventCopy: boolean;
  preventPrint: boolean;
  preventExport: boolean;
  accessControl: "open" | "internal" | "restricted" | "confidential";
}

export interface SensitivityLabelAssignment {
  qlikAccess: string;
  recommendedLabelId: string;
  recommendedLabelName: string;
  level: number;
  protection: SensitivityProtectionSettings;
  rationale: string;
  matchedPattern: string | null;
  category: string;
}

export interface SensitivityLabelsMapResult {
  industry: SensitivityIndustry;
  hierarchy: {
    id: string;
    name: string;
    level: number;
    description: string;
    protection: SensitivityProtectionSettings;
  }[];
  assignments: SensitivityLabelAssignment[];
  unmatchedAccessRows: string[];
  summary: {
    totalRows: number;
    matched: number;
    unmatched: number;
    distinctLabelsUsed: number;
    highestLevelAssigned: number;
    regulations: string[];
  };
}

export type QlikViewIssueType = "oledb" | "connection" | "syntax" | "legacy_function" | "deprecated_chart";
export type QlikViewIssueSeverity = "critical" | "warning" | "info";

export interface QlikViewScriptIssue {
  id: string;
  line: number;
  type: QlikViewIssueType;
  severity: QlikViewIssueSeverity;
  description: string;
  qlikViewSyntax: string;
  qlikSenseEquivalent: string;
}

export interface QlikViewScriptAnalyzeResult {
  issues: QlikViewScriptIssue[];
  summary: {
    total: number;
    critical: number;
    warning: number;
    info: number;
    byType: Record<QlikViewIssueType, number>;
    totalLines: number;
  };
  uniqueSuggestions: string[];
}

export type WorkspaceSensitivity = "public" | "internal" | "confidential" | "highly-confidential";
export type WorkspaceCapacity = "premium" | "ppu" | "shared";
export type WorkspaceComplexity = "low" | "medium" | "high";
export type WorkspaceRefresh = "realtime" | "hourly" | "daily" | "weekly";

export interface WorkspaceSuggestStreamInput {
  id: string;
  name: string;
  department?: string;
  userCount?: number;
  securityRules?: string[];
}

export interface WorkspaceSuggestAppInput {
  id: string;
  name: string;
  streamId: string;
  dataSensitivity?: WorkspaceSensitivity;
  refreshFrequency?: WorkspaceRefresh;
  complexity?: WorkspaceComplexity;
  dependencies?: string[];
  rlsRuleCount?: number;
}

export interface SuggestedAccessRole {
  qlikRole: string;
  powerBIRole: "Admin" | "Member" | "Contributor" | "Viewer";
  userCount: number;
}

export interface SuggestedWorkspace {
  id: string;
  name: string;
  capacityType: WorkspaceCapacity;
  sensitivityLabel: WorkspaceSensitivity;
  appIds: string[];
  accessRoles: SuggestedAccessRole[];
  datasetSharingEnabled: boolean;
  rlsEnabled: boolean;
  reasoning: string;
}

export interface WorkspaceValidationIssue {
  id: string;
  type: "circular-dependency" | "orphaned-app" | "over-privileged" | "missing-stream" | "no-security-rules";
  severity: "critical" | "warning" | "info";
  appIds?: string[];
  workspaceId?: string;
  message: string;
  recommendation: string;
}

export interface WorkspaceSuggestResult {
  workspaces: SuggestedWorkspace[];
  validationIssues: WorkspaceValidationIssue[];
  summary: {
    totalApps: number;
    totalStreams: number;
    totalWorkspaces: number;
    premiumCount: number;
    ppuCount: number;
    sharedCount: number;
    orphanedAppCount: number;
    criticalIssues: number;
    warningIssues: number;
  };
}

export interface RollbackTriggerInput {
  id?: string;
  category: string;
  trigger: string;
  severity: "critical" | "major" | "minor";
  threshold: string;
  autoRollback: boolean;
}

export interface RollbackStepInput {
  id?: string;
  order: number;
  phase: string;
  action: string;
  responsible: string;
  duration: string;
  dependencies?: string[];
  verification: string;
}

export interface RollbackContactInput {
  id?: string;
  name: string;
  role: string;
  department?: string;
  email: string;
  phone?: string;
  notifyOn?: string[];
}

export interface RollbackPlanBuildResult {
  projectName: string;
  triggers: (RollbackTriggerInput & { id: string })[];
  steps: (RollbackStepInput & { id: string; dependencies: string[] })[];
  contacts: (RollbackContactInput & { id: string; notifyOn: string[]; phone: string; department: string })[];
  phaseBreakdown: { phase: string; stepCount: number; durationMinutes: number }[];
  summary: {
    totalTriggers: number;
    autoRollbackCount: number;
    criticalTriggerCount: number;
    totalSteps: number;
    estimatedDurationMinutes: number;
    estimatedDurationHuman: string;
    contactCount: number;
  };
  recommendations: { id: string; severity: "critical" | "warning" | "info"; message: string }[];
}

// Wave 10 — Readiness Assessment
export type ReadinessLevel = "excellent" | "good" | "fair" | "needs_work";
export type ReadinessCategoryLevel = "low" | "medium" | "high";

export interface ReadinessCategoryResult {
  id: string;
  name: string;
  weight: number;
  score: number;
  level: ReadinessCategoryLevel;
  questionsAnswered: number;
  questionsTotal: number;
  recommendations: string[];
}

export interface ReadinessAssessmentResult {
  overallScore: number;
  readinessLevel: ReadinessLevel;
  categoryResults: ReadinessCategoryResult[];
  topRecommendations: { categoryId: string; recommendation: string }[];
  summary: {
    totalQuestions: number;
    answeredQuestions: number;
    completenessPct: number;
    weightCovered: number;
  };
}

// Wave 10 — Timeline Generator
export type TimelineComplexity = "low" | "medium" | "high";
export type MilestoneType = "decision" | "delivery" | "review" | "go-live";

export interface TimelineConfigInput {
  projectName: string;
  startDate: string;
  totalApps: number;
  complexity: TimelineComplexity;
  teamSize: number;
  parallelStreams: number;
}

export interface TimelinePhaseTask {
  id: string;
  name: string;
  startWeek: number;
  duration: number;
  assigned: string;
}

export interface TimelinePhase {
  id: string;
  name: string;
  color: string;
  startWeek: number;
  duration: number;
  dependencies: string[];
  tasks: TimelinePhaseTask[];
}

export interface TimelineMilestone {
  id: string;
  name: string;
  week: number;
  type: MilestoneType;
}

export interface TimelineGenerateResult {
  config: TimelineConfigInput;
  phases: TimelinePhase[];
  milestones: TimelineMilestone[];
  multipliers: { complexity: number; team: number; apps: number; combined: number };
  summary: {
    totalWeeks: number;
    totalTasks: number;
    estimatedEndDate: string;
    estimatedDurationHuman: string;
  };
}

// Wave 10 — CI/CD Template Validator
export type CicdPlatform = "azure-devops" | "github-actions" | "gitlab-ci";
export type CicdPipelineType = "dataset" | "tabular-model" | "report" | "fabric-workspace";
export type CicdStage = "build" | "test" | "deploy";

export interface CicdConfigInput {
  platform: CicdPlatform;
  pipelineType: CicdPipelineType;
  stages: CicdStage[];
  workspaceName: string;
  environment: string;
  enablePreDeployScript: boolean;
  enablePostDeployScript: boolean;
  preDeployScript?: string;
  postDeployScript?: string;
}

export interface CicdRequiredSecret {
  name: string;
  description: string;
  example: string;
}

export interface CicdSetupSection {
  title: string;
  steps: string[];
}

export interface CicdValidationIssue {
  id: string;
  severity: "critical" | "warning" | "info";
  message: string;
}

export interface CicdValidateResult {
  platform: CicdPlatform;
  pipelineType: CicdPipelineType;
  filename: string;
  filePath: string;
  triggerBranches: string[];
  requiredSecrets: CicdRequiredSecret[];
  setupInstructions: CicdSetupSection[];
  validationIssues: CicdValidationIssue[];
  recommendations: string[];
  summary: {
    stageCount: number;
    hasBuild: boolean;
    hasTest: boolean;
    hasDeploy: boolean;
    estimatedRunMinutes: number;
  };
}

// Wave 11 — Dataflow Decision Tool
export type DataflowRecommendation =
  | "dataset-only"
  | "dataflow-dataset"
  | "dataflow-directquery"
  | "datamart";

export interface DataflowDecisionInput {
  answers: Record<string, string>;
}

export interface DataflowDecisionResult {
  recommendation: DataflowRecommendation;
  confidence: number;
  scores: Record<DataflowRecommendation, number>;
  rationale: string[];
  warnings: string[];
  answeredQuestions: number;
  totalQuestions: number;
  isComplete: boolean;
}

// Wave 11 — Composite Model Recommendations
export type StorageMode = "Import" | "DirectQuery" | "Dual";
export type PerformanceImpact = "High" | "Medium" | "Low";

export interface CompositeDataSourceInput {
  tableName: string;
  sourceType: string;
  dataVolume: "small" | "medium" | "large" | "very_large" | "massive";
  updateFrequency: "static" | "monthly" | "weekly" | "daily" | "hourly" | "real_time";
  queryComplexity: "simple" | "moderate" | "complex" | "very_complex";
  latencyRequirement: "instant" | "fast" | "acceptable" | "tolerant";
  freshnessRequirement: "real_time" | "hourly" | "daily" | "weekly" | "monthly";
}

export interface StorageRecommendationResult {
  tableName: string;
  recommendedMode: StorageMode;
  reasoning: string;
  pros: string[];
  cons: string[];
  performanceImpact: PerformanceImpact;
  refreshStrategy: string;
  warnings: string[];
}

export interface CompositeModelAnalysisResult {
  recommendations: StorageRecommendationResult[];
  summary: {
    totalTables: number;
    importCount: number;
    directQueryCount: number;
    dualCount: number;
    warningsCount: number;
    isCompositeRecommended: boolean;
  };
}

// Wave 11 — Direct Discovery / Legacy Connection Mapping
export type LegacyConnectionType = "Direct Discovery" | "ODBC" | "OLE DB";
export type ConnectionPriority = "high" | "medium" | "low";

export interface LegacyConnectionInput {
  id: string;
  name: string;
  type: LegacyConnectionType;
  sourceSystem: string;
  status: "active" | "inactive" | "deprecated";
  connectionString?: string;
}

export interface ConnectionMigrationMapping {
  id: string;
  name: string;
  sourceType: LegacyConnectionType;
  targetConnector: string;
  recommendedMode: "DirectQuery" | "Import" | "Composite";
  gatewayRequired: boolean;
  priority: ConnectionPriority;
  recommendation: string;
  steps: string[];
  warnings: string[];
  transformedConnectionString?: string;
}

export interface DirectDiscoveryMappingResult {
  mappings: ConnectionMigrationMapping[];
  summary: {
    total: number;
    directDiscovery: number;
    odbc: number;
    oleDb: number;
    gatewayRequired: number;
    highPriority: number;
    deprecatedCount: number;
  };
  gatewayRequired: boolean;
}

export type ExtensionCategory = "visualization" | "mashup" | "widget" | "sse" | "security";
export type ReplacementType = "native" | "appsource" | "custom" | "workaround";
export type ComplexityLevel = "low" | "medium" | "high" | "critical";

export interface ExtensionInput {
  id: string;
  name: string;
  category: ExtensionCategory;
  usageCount: number;
  complexity: ComplexityLevel;
  replacementType: ReplacementType;
  migrationEffort: number;
}

export interface ExtensionInventoryResult {
  totalExtensions: number;
  totalEffortHours: number;
  totalEffortDays: number;
  criticalCount: number;
  byCategory: Record<ExtensionCategory, number>;
  byReplacementType: Record<ReplacementType, number>;
  byComplexity: Record<ComplexityLevel, number>;
  topByUsage: Array<{ id: string; name: string; usageCount: number; migrationEffort: number }>;
  recommendations: string[];
}

export type PipelineEnvironment = "development" | "test" | "production";
export type PipelineDeploymentType = "manual" | "scheduled" | "auto";
export type PipelineTrigger = "manual" | "scheduled" | "on-commit";
export type PipelineDataType = "sql" | "sharepoint" | "api" | "file" | "dataverse";

export interface PipelineWorkspaceMappingInput {
  qlikStreamName: string;
  devWorkspace: string;
  testWorkspace: string;
  prodWorkspace: string;
}

export interface PipelineStageInput {
  name: string;
  environment: PipelineEnvironment;
  workspace: string;
  approvers: string[];
  autoApprove: boolean;
  deploymentType: PipelineDeploymentType;
}

export interface PipelineApprovalInput {
  stageName: string;
  approverRole: string;
  approverEmail: string;
}

export interface PipelineRuleInput {
  name: string;
  triggerType: PipelineTrigger;
  rollbackEnabled: boolean;
  rollbackTimeoutMinutes: number;
}

export interface PipelineDataSourceInput {
  sourceName: string;
  devConnection: string;
  testConnection: string;
  prodConnection: string;
  dataType: PipelineDataType;
}

export interface PipelinePlanInput {
  workspaceMappings: PipelineWorkspaceMappingInput[];
  stages: PipelineStageInput[];
  approvalWorkflows: PipelineApprovalInput[];
  deploymentRules: PipelineRuleInput[];
  dataSources: PipelineDataSourceInput[];
}

export interface PipelineValidationIssue {
  id: string;
  severity: "critical" | "warning" | "info";
  message: string;
}

export interface DeploymentPlanResult {
  markdown: string;
  validationIssues: PipelineValidationIssue[];
  recommendations: string[];
  estimatedRolloutDays: number;
  stageCount: number;
  approverCount: number;
}

export interface SlaMetricInput {
  id: string;
  name: string;
  status: "healthy" | "warning" | "critical";
}

export interface SlaRefreshInput {
  id: string;
  datasetName: string;
  status: "success" | "warning" | "failed";
  successRate: number;
}

export interface SlaIncidentInput {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "resolved" | "closed";
  detectedAt: string;
  resolvedAt: string | null;
}

export interface SlaSummaryInput {
  slaMetrics: SlaMetricInput[];
  refreshSlas: SlaRefreshInput[];
  incidents: SlaIncidentInput[];
}

export interface SlaSummaryResult {
  overallStatus: "healthy" | "warning" | "critical";
  complianceRate: number;
  healthyCount: number;
  warningCount: number;
  criticalCount: number;
  totalSlas: number;
  refreshSuccessRate: number;
  failedRefreshes: number;
  openIncidents: number;
  criticalIncidents: number;
  mttrMinutes: number | null;
  recommendations: string[];
}

export type AlertComplexity = "Low" | "Medium" | "High";

export interface QlikAlertInput {
  name: string;
  conditionExpression: string;
  triggerMeasure: string;
  thresholdValue: string;
  recipients: string;
  schedule: string;
}

export interface AlertConversionEntry {
  alertName: string;
  originalCondition: string;
  alertType: string;
  migrationComplexity: AlertComplexity;
  powerBIApproach: string;
  configurationSteps: string[];
  limitations: string[];
  powerAutomateRequired: boolean;
  recipientMapping: Array<{ qlikUser: string; powerBIUser: string }>;
}

export interface AlertConversionBatchResult {
  results: AlertConversionEntry[];
  summary: {
    total: number;
    powerAutomateRequired: number;
    byComplexity: { Low: number; Medium: number; High: number };
    byType: Record<string, number>;
  };
  recommendations: string[];
}

export interface ParallelRunScenarioInput {
  id: string;
  status: "active" | "paused" | "completed" | "pending";
  progress: number;
}

export interface ParallelComparisonInput {
  id: string;
  status: "match" | "within_threshold" | "exceeds_threshold";
  variancePercent: number;
}

export interface ParallelDiscrepancyInput {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "resolved" | "wont_fix";
}

export interface ParallelReadinessInput {
  id: string;
  category: string;
  isComplete: boolean;
}

export interface ParallelStakeholderInput {
  id: string;
  hasSigned: boolean;
  decision?: "approve" | "reject" | "conditional";
}

export interface ParallelRunSummaryInput {
  scenarios: ParallelRunScenarioInput[];
  comparisons: ParallelComparisonInput[];
  discrepancies: ParallelDiscrepancyInput[];
  readiness: ParallelReadinessInput[];
  stakeholders: ParallelStakeholderInput[];
}

export interface ParallelRunSummaryResult {
  scenarioStats: { total: number; active: number; completed: number; avgProgress: number };
  comparisonStats: { total: number; matches: number; withinThreshold: number; exceedsThreshold: number; matchRate: number };
  discrepancyStats: { total: number; open: number; resolved: number; criticalOpen: number };
  readinessStats: { total: number; complete: number; readinessScore: number };
  stakeholderStats: { total: number; signed: number; approved: number; rejected: number };
  goLiveRecommendation: "go" | "conditional" | "no-go";
  blockers: string[];
  recommendations: string[];
}

export interface TrainingUserInput {
  id: string;
  department: string;
  status: "completed" | "in-progress" | "not-started" | "overdue";
  progressPercent: number;
}

export interface TrainingDepartmentInput {
  department: string;
  totalUsers: number;
  completed: number;
  overdue: number;
  completionRate: number;
}

export interface TrainingCertificationInput {
  id: string;
  name: string;
  usersAchieved: number;
  totalEligible: number;
}

export interface TrainingProgressInput {
  users: TrainingUserInput[];
  departments: TrainingDepartmentInput[];
  certifications: TrainingCertificationInput[];
}

export interface TrainingProgressResult {
  overallCompletion: number;
  totalUsers: number;
  completedUsers: number;
  inProgressUsers: number;
  notStartedUsers: number;
  overdueUsers: number;
  atRiskCount: number;
  topDepartments: Array<{ department: string; completionRate: number }>;
  laggingDepartments: Array<{ department: string; completionRate: number; overdue: number }>;
  certificationGaps: Array<{ id: string; name: string; achievementRate: number; gap: number }>;
  recommendations: string[];
}

export type DataflowDatasetAnswers = Record<string, string>;

export interface DataflowDatasetDecisionResult {
  recommendation: "dataset-only" | "dataflow-only" | "dataflow-dataset" | "directquery";
  confidence: number;
  scores: Record<string, number>;
  alternatives: string[];
  isComplete: boolean;
  answeredCount: number;
  totalQuestions: number;
}

export interface EndorsementMappingInput {
  id: string;
  qlikApp: string;
  endorsementLevel: "certified" | "promoted" | "none";
  targetWorkspace: string;
}

export interface EndorsementCriterionInput {
  id: string;
  name: string;
  required: boolean;
}

export interface EndorsementGovernanceInput {
  contentType: string;
  certified: boolean;
  promoted: boolean;
  requiresReview: boolean;
  reviewFrequency: string;
}

export interface EndorsementWorkflowStepInput {
  id: string;
  role: string;
  action: string;
}

export interface EndorsementAnalysisInput {
  mappings: EndorsementMappingInput[];
  criteria: EndorsementCriterionInput[];
  governanceMatrix: EndorsementGovernanceInput[];
  workflowSteps: EndorsementWorkflowStepInput[];
}

export interface EndorsementAnalysisResult {
  totals: { mappings: number; certified: number; promoted: number; none: number };
  certificationRate: number;
  requiredCriteria: number;
  optionalCriteria: number;
  governanceCoverage: { total: number; certified: number; promoted: number; reviewed: number };
  workflowGaps: string[];
  recommendations: string[];
}

export interface QlikKpiInput {
  id: string;
  name: string;
  expression: string;
  targetExpression: string;
  statusCondition: string;
  trendType: string;
}

export interface PowerBiGoalSpec {
  id: string;
  sourceKpiId: string;
  name: string;
  currentValueDax: string;
  targetValueDax: string;
  statusRules: Array<{ condition: string; status: "on-track" | "at-risk" | "behind" | "exceeded" }>;
  trendIndicator: "up-down" | "percentage" | "currency" | "gauge" | "default";
  complexity: "low" | "medium" | "high";
  warnings: string[];
}

export interface GoalsMigrationResult {
  goals: PowerBiGoalSpec[];
  summary: {
    total: number;
    byComplexity: { low: number; medium: number; high: number };
    needsManualReview: number;
  };
  recommendations: string[];
}

export interface AssocFieldInput {
  name: string;
  isPrimaryKey?: boolean;
  isForeignKey?: boolean;
  referencesTable?: string;
}

export interface AssocTableInput {
  id: string;
  name: string;
  fields: AssocFieldInput[];
  recordCount?: number;
}

export interface AssocModelAnalysisResult {
  tableClassifications: Array<{ id: string; name: string; type: "fact" | "dimension" | "bridge" | "unknown"; rationale: string }>;
  associations: Array<{ from: string; to: string; keyField: string; cardinality: "one-to-one" | "one-to-many" | "many-to-many"; type: "explicit" | "automatic" }>;
  warnings: Array<{ id: string; type: "synthetic" | "circular" | "many-to-many" | "snowflake" | "missing-date"; severity: "high" | "medium" | "low"; tables: string[]; message: string; recommendation: string }>;
  recommendations: string[];
  stats: { tables: number; facts: number; dimensions: number; bridges: number; associations: number; syntheticKeyGroups: number; circularReferences: number };
}

export interface QlikBookmarkInput {
  id: string;
  name: string;
  selectionState: string;
  layoutState: string;
  associatedApp: string;
  type: "personal" | "shared";
}

export interface QlikStoryInput {
  id: string;
  name: string;
  slides: number;
  narrativeText: string;
  mediaContent: string[];
  associatedApp: string;
}

export interface BookmarkStoryConversionResult {
  bookmarks: Array<{ sourceId: string; name: string; powerBiType: "personal-bookmark" | "report-bookmark"; complexity: "low" | "medium" | "high"; warnings: string[]; mappedFilters: string[] }>;
  stories: Array<{ sourceId: string; name: string; targetMethod: "powerpoint-export" | "bookmark-tour"; estimatedSlides: number; warnings: string[] }>;
  summary: { totalBookmarks: number; personal: number; shared: number; totalStories: number; totalSlides: number; needsManualReview: number };
  recommendations: string[];
}

export interface DbtNodeInput {
  id: string;
  name: string;
  type: "source" | "staging" | "intermediate" | "mart" | "exposure";
  schema: string;
  materialized: "view" | "table" | "incremental" | "ephemeral";
  columns: number;
  tests: number;
  testsPassing: number;
  upstream: string[];
  downstream: string[];
  tags: string[];
}

export interface DbtLineageAnalysisResult {
  layerCounts: { source: number; staging: number; intermediate: number; mart: number; exposure: number };
  testCoverage: { totalTests: number; passing: number; failing: number; passRate: number; nodesWithFailingTests: string[] };
  orphans: string[];
  brokenEdges: Array<{ from: string; to: string; reason: "unknown-target" | "missing-back-reference" }>;
  exposureGaps: string[];
  piiNodesMissingTag: string[];
  recommendations: string[];
}

export interface ChangeReqInput {
  id: string;
  title: string;
  type: "technical" | "process" | "organizational" | "infrastructure";
  priority: "critical" | "high" | "medium" | "low";
  status: "draft" | "submitted" | "review" | "approved" | "implemented";
  impact: "high" | "medium" | "low";
  department: string;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentImpactInput {
  id: string;
  name: string;
  userCount: number;
  impactLevel: "high" | "medium" | "low";
  riskLevel: "high" | "medium" | "low";
  trainingNeeds: string[];
}

export interface ApprovalStepInput {
  id: string;
  requestId: string;
  approver: string;
  role: string;
  status: "pending" | "approved" | "rejected";
  timestamp: string;
}

export interface ChangeManagementAnalysisResult {
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
  byType: Record<string, number>;
  byDepartment: Array<{ department: string; count: number; criticalCount: number }>;
  stuckRequests: Array<{ id: string; title: string; status: string; daysInStatus: number }>;
  blockedApprovals: Array<{ requestId: string; pendingApprover: string; reason: string }>;
  totalAffectedUsers: number;
  highRiskDepartments: string[];
  recommendations: string[];
}

export interface PaginatedReportInput {
  id: string;
  name: string;
  dataSourceType: "SQL Server" | "Azure SQL" | "Power BI Dataset" | "Oracle" | "PostgreSQL";
  status: "Active" | "Paused" | "Failed" | "Pending Migration";
  migrationStatus: "Not Started" | "In Progress" | "Completed" | "N/A";
}

export interface PaginatedReportsAnalysisResult {
  totalReports: number;
  byStatus: Record<string, number>;
  byMigrationStatus: Record<string, number>;
  migrationProgressPercent: number;
  gatewayRequired: number;
  cloudNative: number;
  blockers: Array<{ id: string; name: string; reason: string }>;
  checklistCompletion: { completed: number; total: number; percent: number };
  recommendations: string[];
}

export interface RbgStepInput {
  id: string;
  order: number;
  phase: string;
  responsible: string;
  estimatedTime: string;
  dependencies: string[];
  completed: boolean;
}

export interface RbgTriggerInput {
  id: string;
  category: string;
  severity: "critical" | "major" | "minor";
}

export interface RbgDrillInput {
  id: string;
  scheduledDate: string;
  status: "scheduled" | "completed" | "cancelled";
}

export interface RbgTestLogInput {
  id: string;
  result: "passed" | "failed" | "partial";
}

export interface RbgIssueInput {
  id: string;
  severity: "critical" | "major" | "minor";
  status: "open" | "in-progress" | "resolved";
}

export interface RbgPlanAnalysisResult {
  totalEstimatedMinutes: number;
  byPhase: Record<string, { stepCount: number; minutes: number }>;
  criticalPath: { steps: string[]; minutes: number };
  unmetDependencies: Array<{ step: string; missing: string }>;
  drillStats: { scheduled: number; completed: number; recentCompletedDays: number | null };
  testPassRate: number;
  openCriticalIssues: number;
  readinessScore: number;
  readinessLevel: "ready" | "almost-ready" | "needs-work" | "not-ready";
  recommendations: string[];
}

export interface PbiDeploymentWorkspaceInput {
  id: string;
  name: string;
  capacityType: "shared" | "premium" | "fabric";
  dashboardCount: number;
  memberCount: number;
}
export interface PbiDeploymentJobInput {
  id: string;
  reportName: string;
  targetWorkspace: string;
  status: "pending" | "deploying" | "deployed" | "failed";
  progress: number;
  errorMessage?: string | null;
}
export interface PbiDeploymentAnalysisResult {
  totalReports: number;
  deployedCount: number;
  pendingCount: number;
  failedCount: number;
  successRate: number;
  failureCategories: { category: string; count: number }[];
  workspaceLoad: { workspaceName: string; capacityType: string; activeJobs: number; capacityWarning: boolean }[];
  sharedCapacityWarnings: string[];
  recommendations: string[];
}

export interface EmbeddedSkuInput {
  sku: string;
  type: "A-SKU" | "EM-SKU";
  vCores: number;
  costPerHour: number;
  costPerMonth: number;
  maxConcurrentUsers: number;
  autoPause: boolean;
}
export interface EmbeddedRecommendInput {
  concurrentUsers: number;
  reportsRendered: number;
  avgRenderTimeSec: number;
  peakHoursPerDay: number;
  autoPauseEnabled: boolean;
  autoPauseHours: number;
  isExternalUsers: boolean;
  multiTenant: boolean;
  skus: EmbeddedSkuInput[];
}
export interface EmbeddedRecommendationResult {
  recommendedSku: string;
  rationale: string;
  estimatedMonthlyCost: number;
  savingsFromAutoPause: number;
  embeddingMode: "App Owns Data" | "User Owns Data";
  rlsPattern: "Static RLS" | "Dynamic RLS" | "Custom Data Identity";
  utilizationPercent: number;
  warnings: string[];
  recommendations: string[];
}

export interface QlikCloudAppInput {
  id: string;
  name: string;
  spaceName: string;
  size: string;
  sheets: number;
  measures: number;
  dimensions: number;
  expressions: number;
  lastReloadTime: string;
}
export interface QlikImportPlanResult {
  totalApps: number;
  totalExpressions: number;
  totalMeasures: number;
  totalDimensions: number;
  totalSizeMB: number;
  byComplexity: { low: number; medium: number; high: number };
  bySpace: { spaceName: string; appCount: number; totalExpressions: number }[];
  estimatedMigrationWeeks: number;
  staleApps: { id: string; name: string; daysSinceReload: number }[];
  largeApps: { id: string; name: string; sizeMB: number }[];
  recommendations: string[];
}

export interface AiAssistantQueryInput {
  question: string;
  context?: string;
}
export interface AiAssistantSuggestion {
  type: "recommendation" | "warning" | "success" | "info";
  title: string;
  details: string[];
  followUpQuestions: string[];
  category: "expression" | "dashboard" | "security" | "timeline" | "performance" | "data-model" | "general";
}

export interface DaBusinessObjectInput {
  id: string;
  name: string;
  eventSource: string;
  properties: { id: string; name: string; type: string; source: string }[];
  stateTracking: boolean;
}
export interface DaTriggerInput {
  id: string;
  name: string;
  objectId: string;
  conditionType: string;
  condition: string;
  threshold: string;
  actionType: string;
  recipients: string;
  enabled: boolean;
  escalationEnabled: boolean;
  escalationMinutes: number;
}
export interface DaConnectionInput {
  id: string;
  name: string;
  type: string;
  status: "connected" | "disconnected" | "pending";
}
export interface DataActivatorValidationResult {
  totalObjects: number;
  totalTriggers: number;
  enabledTriggers: number;
  disconnectedConnections: number;
  orphanTriggers: { id: string; name: string; reason: string }[];
  invalidThresholds: { id: string; name: string; reason: string }[];
  missingRecipients: { id: string; name: string }[];
  escalationGaps: { id: string; name: string; reason: string }[];
  unusedObjects: { id: string; name: string }[];
  validationScore: number;
  readinessLevel: "ready" | "needs-fixes" | "not-ready";
  recommendations: string[];
}

export interface MobileIssueInput {
  severity: "error" | "warning" | "info";
}
export interface MobileTouchAreaInput {
  size: "adequate" | "small" | "too-small";
}
export interface MobileTextAnalysisInput {
  smallTextCount: number;
  goodTextCount: number;
}
export interface MobilePerformanceInput {
  loadTime: number;
  interactiveTime: number;
}
export interface MobileDashboardInput {
  id: string;
  name: string;
  issues: MobileIssueInput[];
  touchAreas: MobileTouchAreaInput[];
  textAnalysis: MobileTextAnalysisInput;
  performance: MobilePerformanceInput;
}
export interface MobileReadinessResult {
  totalDashboards: number;
  averageScore: number;
  readyForMobile: number;
  needsWork: number;
  notReady: number;
  perDashboard: { id: string; name: string; score: number; level: "ready" | "needs-work" | "not-ready"; topIssue: string | null }[];
  topRecommendations: string[];
}
