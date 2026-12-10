import { withOwnTransaction } from "./trxAware";
import type {
  ValidationRule,
  InsertValidationRule,
  ValidationResult,
  InsertValidationResult,
  SectionAccessRule,
  InsertSectionAccessRule,
  RlsMapping,
  InsertRlsMapping,
  LoadScript,
  InsertLoadScript,
  ScriptTransformation,
  InsertScriptTransformation,
  DataLineage,
  InsertDataLineage,
  VisualMapping,
  InsertVisualMapping,
  ThemeDefinition,
  InsertThemeDefinition,
  ModelAnalysis,
  InsertModelAnalysis,
  OptimizationRecommendation,
  InsertOptimizationRecommendation,
  RegressionTest,
  InsertRegressionTest,
  TestRun,
  InsertTestRun,
  TestSchedule,
  InsertTestSchedule,
} from "@shared/schema";
import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";
import type { ScopeContext } from "../middleware/scope";

function applyJobCollectionScope(
  query: any,
  scope: ScopeContext | null | undefined,
  jobIdRef: string,
): any {
  if (!scope || scope.role === "admin") return query;

  if (
    scope.departmentAllowlist?.length === 0 ||
    scope.dataClassAllowlist?.length === 0
  ) {
    return query.where(sql`1 = 0`);
  }

  const jobRef = sql.ref(jobIdRef);
  let condition = sql`scope_job.id = ${jobRef}`;
  if (scope.departmentAllowlist !== null) {
    condition = sql`${condition} AND (
      scope_job.department IS NULL
      OR scope_job.department IN (${sql.join(scope.departmentAllowlist)})
    )`;
  }
  if (scope.dataClassAllowlist !== null) {
    condition = sql`${condition} AND scope_job.data_class IN (${sql.join(scope.dataClassAllowlist)})`;
  }

  // Non-admin collection reads fail closed for unbound/legacy rows too:
  // the row must join to a real conversion job inside the caller's scope.
  return query.where(sql`EXISTS (
    SELECT 1
    FROM conversion_jobs AS scope_job
    WHERE ${condition}
  )`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Mapper helpers: snake_case row → camelCase TS, and camelCase → snake_case
// for INSERT/UPDATE values (with JSON.stringify for object/array columns).
// ─────────────────────────────────────────────────────────────────────────────

function jsonParse<T>(v: string | null | undefined): T | null {
  if (v === null || v === undefined) return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
}

function jsonStringify(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return JSON.stringify(v);
}

// ── validation_rules ────────────────────────────────────────────────────────
function toValidationRule(r: any): ValidationRule {
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.name,
    description: r.description,
    validationType: r.validation_type,
    sourceQuery: r.source_query,
    targetQuery: r.target_query,
    fieldName: r.field_name,
    aggregationFunction: r.aggregation_function,
    expectedValue: r.expected_value,
    tolerancePercent: r.tolerance_percent,
    isActive: r.is_active,
    priority: r.priority,
    source: r.source ?? "manual",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function fromValidationRule(v: Partial<ValidationRule> | InsertValidationRule): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("name" in v) o.name = v.name;
  if ("description" in v) o.description = v.description ?? null;
  if ("validationType" in v) o.validation_type = v.validationType;
  if ("sourceQuery" in v) o.source_query = v.sourceQuery ?? null;
  if ("targetQuery" in v) o.target_query = v.targetQuery ?? null;
  if ("fieldName" in v) o.field_name = v.fieldName ?? null;
  if ("aggregationFunction" in v) o.aggregation_function = v.aggregationFunction ?? null;
  if ("expectedValue" in v) o.expected_value = v.expectedValue ?? null;
  if ("tolerancePercent" in v) o.tolerance_percent = v.tolerancePercent ?? null;
  if ("isActive" in v) o.is_active = v.isActive;
  if ("priority" in v) o.priority = v.priority;
  if ("source" in v) o.source = (v as any).source;
  if ("createdAt" in v) o.created_at = (v as any).createdAt;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── validation_results ──────────────────────────────────────────────────────
function toValidationResult(r: any): ValidationResult {
  return {
    id: r.id,
    ruleId: r.rule_id,
    jobId: r.job_id,
    status: r.status,
    sourceValue: r.source_value,
    targetValue: r.target_value,
    discrepancy: r.discrepancy,
    discrepancyPercent: r.discrepancy_percent,
    executionTimeMs: r.execution_time_ms,
    errorMessage: r.error_message,
    runAt: r.run_at,
  };
}

function fromValidationResult(v: InsertValidationResult): any {
  return {
    rule_id: v.ruleId,
    job_id: v.jobId ?? null,
    status: v.status,
    source_value: v.sourceValue ?? null,
    target_value: v.targetValue ?? null,
    discrepancy: v.discrepancy ?? null,
    discrepancy_percent: v.discrepancyPercent ?? null,
    execution_time_ms: v.executionTimeMs ?? null,
    error_message: v.errorMessage ?? null,
  };
}

// ── section_access_rules ────────────────────────────────────────────────────
function toSectionAccessRule(r: any): SectionAccessRule {
  return {
    id: r.id,
    jobId: r.job_id,
    accessType: r.access_type,
    accessField: r.access_field,
    accessValue: r.access_value,
    reductionFields: jsonParse<string[]>(r.reduction_fields),
    omitFields: jsonParse<string[]>(r.omit_fields),
    originalScript: r.original_script,
    isActive: r.is_active,
    notes: r.notes,
    createdAt: r.created_at,
  };
}

function fromSectionAccessRule(v: Partial<SectionAccessRule> | InsertSectionAccessRule): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("accessType" in v) o.access_type = v.accessType;
  if ("accessField" in v) o.access_field = v.accessField;
  if ("accessValue" in v) o.access_value = v.accessValue ?? null;
  if ("reductionFields" in v) o.reduction_fields = jsonStringify(v.reductionFields ?? null);
  if ("omitFields" in v) o.omit_fields = jsonStringify(v.omitFields ?? null);
  if ("originalScript" in v) o.original_script = v.originalScript ?? null;
  if ("isActive" in v) o.is_active = v.isActive;
  if ("notes" in v) o.notes = v.notes ?? null;
  return o;
}

// ── rls_mappings ────────────────────────────────────────────────────────────
function toRlsMapping(r: any): RlsMapping {
  return {
    id: r.id,
    sectionAccessId: r.section_access_id,
    jobId: r.job_id,
    roleName: r.role_name,
    tableName: r.table_name,
    daxFilter: r.dax_filter,
    userMapping: jsonParse(r.user_mapping),
    conversionStatus: r.conversion_status,
    confidenceScore: r.confidence_score,
    warnings: jsonParse<string[]>(r.warnings),
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromRlsMapping(v: Partial<RlsMapping> | InsertRlsMapping): any {
  const o: any = {};
  if ("sectionAccessId" in v) o.section_access_id = v.sectionAccessId ?? null;
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("roleName" in v) o.role_name = v.roleName;
  if ("tableName" in v) o.table_name = v.tableName;
  if ("daxFilter" in v) o.dax_filter = v.daxFilter;
  if ("userMapping" in v) o.user_mapping = jsonStringify(v.userMapping ?? null);
  if ("conversionStatus" in v) o.conversion_status = v.conversionStatus;
  if ("confidenceScore" in v) o.confidence_score = v.confidenceScore;
  if ("warnings" in v) o.warnings = jsonStringify(v.warnings ?? null);
  if ("notes" in v) o.notes = v.notes ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── load_scripts ────────────────────────────────────────────────────────────
function toLoadScript(r: any): LoadScript {
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.name,
    scriptType: r.script_type,
    originalContent: r.original_content,
    parsedStructure: jsonParse(r.parsed_structure),
    tableCount: r.table_count,
    variableCount: r.variable_count,
    includeCount: r.include_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromLoadScript(v: Partial<LoadScript> | InsertLoadScript): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("name" in v) o.name = v.name;
  if ("scriptType" in v) o.script_type = v.scriptType;
  if ("originalContent" in v) o.original_content = v.originalContent;
  if ("parsedStructure" in v) o.parsed_structure = jsonStringify(v.parsedStructure ?? null);
  if ("tableCount" in v) o.table_count = v.tableCount ?? null;
  if ("variableCount" in v) o.variable_count = v.variableCount ?? null;
  if ("includeCount" in v) o.include_count = v.includeCount ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── script_transformations ──────────────────────────────────────────────────
function toScriptTransformation(r: any): ScriptTransformation {
  return {
    id: r.id,
    scriptId: r.script_id,
    transformationType: r.transformation_type,
    tableName: r.table_name,
    originalCode: r.original_code,
    powerQueryM: r.power_query_m,
    dataflowJson: r.dataflow_json,
    conversionStatus: r.conversion_status,
    confidenceScore: r.confidence_score,
    lineNumber: r.line_number,
    dependencies: jsonParse<string[]>(r.dependencies),
    notes: r.notes,
    createdAt: r.created_at,
  };
}

function fromScriptTransformation(v: Partial<ScriptTransformation> | InsertScriptTransformation): any {
  const o: any = {};
  if ("scriptId" in v) o.script_id = v.scriptId;
  if ("transformationType" in v) o.transformation_type = v.transformationType;
  if ("tableName" in v) o.table_name = v.tableName ?? null;
  if ("originalCode" in v) o.original_code = v.originalCode;
  if ("powerQueryM" in v) o.power_query_m = v.powerQueryM ?? null;
  if ("dataflowJson" in v) o.dataflow_json = v.dataflowJson ?? null;
  if ("conversionStatus" in v) o.conversion_status = v.conversionStatus;
  if ("confidenceScore" in v) o.confidence_score = v.confidenceScore ?? null;
  if ("lineNumber" in v) o.line_number = v.lineNumber ?? null;
  if ("dependencies" in v) o.dependencies = jsonStringify(v.dependencies ?? null);
  if ("notes" in v) o.notes = v.notes ?? null;
  return o;
}

// ── data_lineage ────────────────────────────────────────────────────────────
function toDataLineage(r: any): DataLineage {
  return {
    id: r.id,
    jobId: r.job_id,
    sourceTable: r.source_table,
    sourceField: r.source_field,
    sourceType: r.source_type,
    targetTable: r.target_table,
    targetField: r.target_field,
    targetType: r.target_type,
    transformationDescription: r.transformation_description,
    transformationId: r.transformation_id,
    lineageLevel: r.lineage_level,
    createdAt: r.created_at,
  };
}

function fromDataLineage(v: InsertDataLineage): any {
  return {
    job_id: v.jobId ?? null,
    source_table: v.sourceTable,
    source_field: v.sourceField ?? null,
    source_type: v.sourceType ?? null,
    target_table: v.targetTable,
    target_field: v.targetField ?? null,
    target_type: v.targetType ?? null,
    transformation_description: v.transformationDescription ?? null,
    transformation_id: v.transformationId ?? null,
    lineage_level: v.lineageLevel ?? 0,
  };
}

// ── visual_mappings ─────────────────────────────────────────────────────────
function toVisualMapping(r: any): VisualMapping {
  return {
    id: r.id,
    jobId: r.job_id,
    qlikObjectId: r.qlik_object_id,
    qlikChartType: r.qlik_chart_type,
    powerbiVisualType: r.powerbi_visual_type,
    title: r.title,
    dimensions: jsonParse(r.dimensions),
    measures: jsonParse(r.measures),
    sortOrder: jsonParse(r.sort_order),
    conditionalFormatting: jsonParse(r.conditional_formatting),
    positionX: r.position_x,
    positionY: r.position_y,
    width: r.width,
    height: r.height,
    sheetName: r.sheet_name,
    conversionNotes: r.conversion_notes,
    requiresCustomVisual: r.requires_custom_visual,
    createdAt: r.created_at,
  };
}

function fromVisualMapping(v: Partial<VisualMapping> | InsertVisualMapping): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("qlikObjectId" in v) o.qlik_object_id = v.qlikObjectId ?? null;
  if ("qlikChartType" in v) o.qlik_chart_type = v.qlikChartType;
  if ("powerbiVisualType" in v) o.powerbi_visual_type = v.powerbiVisualType;
  if ("title" in v) o.title = v.title ?? null;
  if ("dimensions" in v) o.dimensions = jsonStringify(v.dimensions ?? null);
  if ("measures" in v) o.measures = jsonStringify(v.measures ?? null);
  if ("sortOrder" in v) o.sort_order = jsonStringify(v.sortOrder ?? null);
  if ("conditionalFormatting" in v) o.conditional_formatting = jsonStringify(v.conditionalFormatting ?? null);
  if ("positionX" in v) o.position_x = v.positionX ?? null;
  if ("positionY" in v) o.position_y = v.positionY ?? null;
  if ("width" in v) o.width = v.width ?? null;
  if ("height" in v) o.height = v.height ?? null;
  if ("sheetName" in v) o.sheet_name = v.sheetName ?? null;
  if ("conversionNotes" in v) o.conversion_notes = v.conversionNotes ?? null;
  if ("requiresCustomVisual" in v) o.requires_custom_visual = v.requiresCustomVisual ?? null;
  return o;
}

// ── theme_definitions ───────────────────────────────────────────────────────
function toThemeDefinition(r: any): ThemeDefinition {
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.name,
    primaryColor: r.primary_color,
    secondaryColors: jsonParse<string[]>(r.secondary_colors),
    fontFamily: r.font_family,
    fontSize: r.font_size,
    backgroundColor: r.background_color,
    foregroundColor: r.foreground_color,
    chartColors: jsonParse<string[]>(r.chart_colors),
    powerbiThemeJson: r.powerbi_theme_json,
    createdAt: r.created_at,
  };
}

function fromThemeDefinition(v: Partial<ThemeDefinition> | InsertThemeDefinition): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("name" in v) o.name = v.name;
  if ("primaryColor" in v) o.primary_color = v.primaryColor ?? null;
  if ("secondaryColors" in v) o.secondary_colors = jsonStringify(v.secondaryColors ?? null);
  if ("fontFamily" in v) o.font_family = v.fontFamily ?? null;
  if ("fontSize" in v) o.font_size = v.fontSize ?? null;
  if ("backgroundColor" in v) o.background_color = v.backgroundColor ?? null;
  if ("foregroundColor" in v) o.foreground_color = v.foregroundColor ?? null;
  if ("chartColors" in v) o.chart_colors = jsonStringify(v.chartColors ?? null);
  if ("powerbiThemeJson" in v) o.powerbi_theme_json = v.powerbiThemeJson ?? null;
  return o;
}

// ── model_analysis ──────────────────────────────────────────────────────────
function toModelAnalysis(r: any): ModelAnalysis {
  return {
    id: r.id,
    jobId: r.job_id,
    totalTables: r.total_tables,
    totalRelationships: r.total_relationships,
    totalColumns: r.total_columns,
    totalMeasures: r.total_measures,
    estimatedRowCount: r.estimated_row_count,
    estimatedSizeMb: r.estimated_size_mb,
    isStarSchema: r.is_star_schema,
    hasCircularRelationships: r.has_circular_relationships,
    hasInactiveRelationships: r.has_inactive_relationships,
    calculatedColumnsCount: r.calculated_columns_count,
    complexMeasuresCount: r.complex_measures_count,
    modelStructure: jsonParse(r.model_structure),
    analysisNotes: r.analysis_notes,
    overallScore: r.overall_score,
    analyzedAt: r.analyzed_at,
  };
}

function fromModelAnalysis(v: Partial<ModelAnalysis> | InsertModelAnalysis): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("totalTables" in v) o.total_tables = v.totalTables ?? null;
  if ("totalRelationships" in v) o.total_relationships = v.totalRelationships ?? null;
  if ("totalColumns" in v) o.total_columns = v.totalColumns ?? null;
  if ("totalMeasures" in v) o.total_measures = v.totalMeasures ?? null;
  if ("estimatedRowCount" in v) o.estimated_row_count = v.estimatedRowCount ?? null;
  if ("estimatedSizeMb" in v) o.estimated_size_mb = v.estimatedSizeMb ?? null;
  if ("isStarSchema" in v) o.is_star_schema = v.isStarSchema ?? null;
  if ("hasCircularRelationships" in v) o.has_circular_relationships = v.hasCircularRelationships ?? null;
  if ("hasInactiveRelationships" in v) o.has_inactive_relationships = v.hasInactiveRelationships ?? null;
  if ("calculatedColumnsCount" in v) o.calculated_columns_count = v.calculatedColumnsCount ?? null;
  if ("complexMeasuresCount" in v) o.complex_measures_count = v.complexMeasuresCount ?? null;
  if ("modelStructure" in v) o.model_structure = jsonStringify(v.modelStructure ?? null);
  if ("analysisNotes" in v) o.analysis_notes = v.analysisNotes ?? null;
  if ("overallScore" in v) o.overall_score = v.overallScore ?? null;
  return o;
}

// ── optimization_recommendations ────────────────────────────────────────────
function toOptimizationRecommendation(r: any): OptimizationRecommendation {
  return {
    id: r.id,
    analysisId: r.analysis_id,
    jobId: r.job_id,
    recommendationType: r.recommendation_type,
    priority: r.priority,
    title: r.title,
    description: r.description,
    impactDescription: r.impact_description,
    estimatedImprovementPercent: r.estimated_improvement_percent,
    tableName: r.table_name,
    columnName: r.column_name,
    suggestedAction: r.suggested_action,
    suggestedCode: r.suggested_code,
    isImplemented: r.is_implemented,
    implementedAt: r.implemented_at,
    createdAt: r.created_at,
  };
}

function fromOptimizationRecommendation(
  v: Partial<OptimizationRecommendation> | InsertOptimizationRecommendation,
): any {
  const o: any = {};
  if ("analysisId" in v) o.analysis_id = v.analysisId;
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("recommendationType" in v) o.recommendation_type = v.recommendationType;
  if ("priority" in v) o.priority = v.priority;
  if ("title" in v) o.title = v.title;
  if ("description" in v) o.description = v.description;
  if ("impactDescription" in v) o.impact_description = v.impactDescription ?? null;
  if ("estimatedImprovementPercent" in v) o.estimated_improvement_percent = v.estimatedImprovementPercent ?? null;
  if ("tableName" in v) o.table_name = v.tableName ?? null;
  if ("columnName" in v) o.column_name = v.columnName ?? null;
  if ("suggestedAction" in v) o.suggested_action = v.suggestedAction ?? null;
  if ("suggestedCode" in v) o.suggested_code = v.suggestedCode ?? null;
  if ("isImplemented" in v) o.is_implemented = v.isImplemented ?? null;
  if ("implementedAt" in v) o.implemented_at = v.implementedAt ?? null;
  return o;
}

// ── regression_tests ────────────────────────────────────────────────────────
function toRegressionTest(r: any): RegressionTest {
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.name,
    description: r.description,
    testType: r.test_type,
    qlikQuery: r.qlik_query,
    powerbiQuery: r.powerbi_query,
    expectedValue: r.expected_value,
    tolerancePercent: r.tolerance_percent,
    kpiName: r.kpi_name,
    tableName: r.table_name,
    fieldName: r.field_name,
    isActive: r.is_active,
    lastRunAt: r.last_run_at,
    lastStatus: r.last_status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromRegressionTest(v: Partial<RegressionTest> | InsertRegressionTest): any {
  const o: any = {};
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("name" in v) o.name = v.name;
  if ("description" in v) o.description = v.description ?? null;
  if ("testType" in v) o.test_type = v.testType;
  if ("qlikQuery" in v) o.qlik_query = v.qlikQuery ?? null;
  if ("powerbiQuery" in v) o.powerbi_query = v.powerbiQuery ?? null;
  if ("expectedValue" in v) o.expected_value = v.expectedValue ?? null;
  if ("tolerancePercent" in v) o.tolerance_percent = v.tolerancePercent ?? null;
  if ("kpiName" in v) o.kpi_name = v.kpiName ?? null;
  if ("tableName" in v) o.table_name = v.tableName ?? null;
  if ("fieldName" in v) o.field_name = v.fieldName ?? null;
  if ("isActive" in v) o.is_active = v.isActive;
  if ("lastRunAt" in v) o.last_run_at = v.lastRunAt ?? null;
  if ("lastStatus" in v) o.last_status = v.lastStatus ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ── test_runs ───────────────────────────────────────────────────────────────
function toTestRun(r: any): TestRun {
  return {
    id: r.id,
    testId: r.test_id,
    jobId: r.job_id,
    status: r.status,
    qlikValue: r.qlik_value,
    powerbiValue: r.powerbi_value,
    discrepancy: r.discrepancy,
    discrepancyPercent: r.discrepancy_percent,
    executionTimeMs: r.execution_time_ms,
    errorMessage: r.error_message,
    screenshotQlik: r.screenshot_qlik,
    screenshotPowerbi: r.screenshot_powerbi,
    runAt: r.run_at,
  };
}

function fromTestRun(v: InsertTestRun): any {
  return {
    test_id: v.testId,
    job_id: v.jobId ?? null,
    status: v.status,
    qlik_value: v.qlikValue ?? null,
    powerbi_value: v.powerbiValue ?? null,
    discrepancy: v.discrepancy ?? null,
    discrepancy_percent: v.discrepancyPercent ?? null,
    execution_time_ms: v.executionTimeMs ?? null,
    error_message: v.errorMessage ?? null,
    screenshot_qlik: v.screenshotQlik ?? null,
    screenshot_powerbi: v.screenshotPowerbi ?? null,
  };
}

// ── test_schedules ──────────────────────────────────────────────────────────
function toTestSchedule(r: any): TestSchedule {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    jobId: r.job_id,
    testIds: jsonParse<string[]>(r.test_ids),
    frequency: r.frequency,
    cronExpression: r.cron_expression,
    isActive: r.is_active,
    lastRunAt: r.last_run_at,
    nextRunAt: r.next_run_at,
    notifyOnFailure: r.notify_on_failure,
    notificationEmail: r.notification_email,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromTestSchedule(v: Partial<TestSchedule> | InsertTestSchedule): any {
  const o: any = {};
  if ("name" in v) o.name = v.name;
  if ("description" in v) o.description = v.description ?? null;
  if ("jobId" in v) o.job_id = v.jobId ?? null;
  if ("testIds" in v) o.test_ids = jsonStringify(v.testIds ?? null);
  if ("frequency" in v) o.frequency = v.frequency;
  if ("cronExpression" in v) o.cron_expression = v.cronExpression ?? null;
  if ("isActive" in v) o.is_active = v.isActive;
  if ("lastRunAt" in v) o.last_run_at = v.lastRunAt ?? null;
  if ("nextRunAt" in v) o.next_run_at = v.nextRunAt ?? null;
  if ("notifyOnFailure" in v) o.notify_on_failure = v.notifyOnFailure ?? null;
  if ("notificationEmail" in v) o.notification_email = v.notificationEmail ?? null;
  if ("updatedAt" in v) o.updated_at = (v as any).updatedAt;
  return o;
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────────────────────

export function createAnalysisMethods(db: AppDatabase) {
  return {
    async getValidationRules(scope?: ScopeContext | null): Promise<ValidationRule[]> {
      let query = db
        .selectFrom("validation_rules")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "validation_rules.job_id");
      const rows = await query.execute();
      return rows.map(toValidationRule);
    },

    async getValidationRulesByJob(jobId: string): Promise<ValidationRule[]> {
      const rows = await db
        .selectFrom("validation_rules")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toValidationRule);
    },

    async getValidationRule(id: string): Promise<ValidationRule | undefined> {
      const row = await db
        .selectFrom("validation_rules")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toValidationRule(row) : undefined;
    },

    async createValidationRule(rule: InsertValidationRule): Promise<ValidationRule> {
      const created = await db
        .insertInto("validation_rules")
        .values(fromValidationRule(rule))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toValidationRule(created);
    },

    async updateValidationRule(
      id: string,
      updates: Partial<ValidationRule>,
    ): Promise<ValidationRule | undefined> {
      const set = { ...fromValidationRule(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("validation_rules")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toValidationRule(updated) : undefined;
    },

    async deleteValidationRule(id: string): Promise<boolean> {
      // validation_results.rule_id FK was demoted in MSSQL — explicitly cascade.
      // withOwnTransaction: joins the caller's transaction when this runs
      // inside an audited mutation (Kysely refuses nested transaction()).
      return await withOwnTransaction(db, async (trx) => {
        await trx.deleteFrom("validation_results").where("rule_id", "=", id).execute();
        const r = await trx
          .deleteFrom("validation_rules")
          .where("id", "=", id)
          .executeTakeFirst();
        return Number(r?.numDeletedRows ?? 0) > 0;
      });
    },

    async getValidationResults(ruleId: string): Promise<ValidationResult[]> {
      const rows = await db
        .selectFrom("validation_results")
        .selectAll()
        .where("rule_id", "=", ruleId)
        .orderBy("run_at", "desc")
        .execute();
      return rows.map(toValidationResult);
    },

    async getAllValidationResults(scope?: ScopeContext | null): Promise<
      Array<ValidationResult & { ruleName: string | null }>
    > {
      let query = db
        .selectFrom("validation_results as vr")
        .leftJoin("validation_rules as rule", "rule.id", "vr.rule_id")
        .selectAll("vr")
        .select("rule.name as rule_name")
        .orderBy("vr.run_at", "desc");
      query = applyJobCollectionScope(query, scope, "vr.job_id");
      const rows = await query.execute();
      return rows.map((r) => ({
        ...toValidationResult(r),
        ruleName: r.rule_name ?? null,
      }));
    },

    async createValidationResult(result: InsertValidationResult): Promise<ValidationResult> {
      const created = await db
        .insertInto("validation_results")
        .values(fromValidationResult(result))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toValidationResult(created);
    },

    /**
     * Idempotently swap the auto-generated rules for a job. Wrapped in a
     * single transaction so a partial failure can never leave the suite
     * half-empty (no auto rules + half a new set). Manual rules are
     * untouched: the DELETE filter is `source = 'auto'` only.
     */
    async regenerateAutoValidationRules(
      jobId: string,
      rules: InsertValidationRule[],
    ): Promise<{ deleted: number; created: number }> {
      return await db.transaction().execute(async (trx) => {
        const deletedRows = await trx
          .deleteFrom("validation_rules")
          .where("job_id", "=", jobId)
          .where("source", "=", "auto")
          .executeTakeFirst();
        const deleted = Number(deletedRows?.numDeletedRows ?? 0);

        if (rules.length === 0) {
          return { deleted, created: 0 };
        }

        const values = rules.map((r) => ({
          ...fromValidationRule({ ...r, jobId, source: "auto" as const }),
        }));
        await trx.insertInto("validation_rules").values(values).execute();
        return { deleted, created: rules.length };
      });
    },

    async getValidationSuiteSummary(
      jobId: string,
    ): Promise<{ auto: number; manual: number; total: number }> {
      const rows = await db
        .selectFrom("validation_rules")
        .select(["source"])
        .where("job_id", "=", jobId)
        .execute();
      let auto = 0;
      let manual = 0;
      for (const r of rows as Array<{ source: "auto" | "manual" | null }>) {
        if (r.source === "auto") auto++;
        else manual++;
      }
      return { auto, manual, total: auto + manual };
    },

    /**
     * Task #14 — single-query aggregate for the Migration Command Center
     * stats endpoint. Replaces the previous N+1 fan-out
     * (`Promise.all(completedJobs.map(getValidationSuiteSummary))`) which
     * fired one round-trip per completed job. For a 1k-dashboard backlog
     * that was ~1k TDS round-trips on every dashboard-load of the page;
     * this is one. The query joins `validation_rules` to
     * `conversion_jobs` filtered to `status='completed'`, so manual rules
     * attached to non-completed jobs are correctly excluded. The
     * `jobsWithAutoSuite` count uses `COUNT(DISTINCT job_id)` over the
     * `source='auto'` partition — denominator (`jobsCompleted`) comes
     * from the caller's already-fetched job list to avoid a second
     * round-trip.
     */
    async getValidationSuiteAggregate(): Promise<{
      autoRulesTotal: number;
      manualRulesTotal: number;
      jobsWithAutoSuite: number;
    }> {
      const row = await sql<{
        auto_rules_total: number | string | null;
        manual_rules_total: number | string | null;
        jobs_with_auto_suite: number | string | null;
      }>`
        SELECT
          SUM(CASE WHEN vr.source = 'auto'   THEN 1 ELSE 0 END) AS auto_rules_total,
          SUM(CASE WHEN vr.source = 'manual' OR vr.source IS NULL THEN 1 ELSE 0 END) AS manual_rules_total,
          COUNT(DISTINCT CASE WHEN vr.source = 'auto' THEN vr.job_id END) AS jobs_with_auto_suite
        FROM validation_rules AS vr
        INNER JOIN conversion_jobs AS cj ON cj.id = vr.job_id
        WHERE cj.status = 'completed'
      `.execute(db);
      const r = (row.rows?.[0] ?? {}) as {
        auto_rules_total: number | string | null;
        manual_rules_total: number | string | null;
        jobs_with_auto_suite: number | string | null;
      };
      const num = (v: number | string | null | undefined) =>
        typeof v === "number" ? v : v == null ? 0 : Number(v) || 0;
      return {
        autoRulesTotal: num(r.auto_rules_total),
        manualRulesTotal: num(r.manual_rules_total),
        jobsWithAutoSuite: num(r.jobs_with_auto_suite),
      };
    },

    async getSectionAccessRules(scope?: ScopeContext | null): Promise<SectionAccessRule[]> {
      let query = db
        .selectFrom("section_access_rules")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "section_access_rules.job_id");
      const rows = await query.execute();
      return rows.map(toSectionAccessRule);
    },

    async getSectionAccessRulesByJob(jobId: string): Promise<SectionAccessRule[]> {
      const rows = await db
        .selectFrom("section_access_rules")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toSectionAccessRule);
    },

    async getSectionAccessRule(id: string): Promise<SectionAccessRule | undefined> {
      const row = await db
        .selectFrom("section_access_rules")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toSectionAccessRule(row) : undefined;
    },

    async createSectionAccessRule(rule: InsertSectionAccessRule): Promise<SectionAccessRule> {
      const created = await db
        .insertInto("section_access_rules")
        .values(fromSectionAccessRule(rule))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toSectionAccessRule(created);
    },

    async updateSectionAccessRule(
      id: string,
      updates: Partial<SectionAccessRule>,
    ): Promise<SectionAccessRule | undefined> {
      const updated = await db
        .updateTable("section_access_rules")
        .set(fromSectionAccessRule(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toSectionAccessRule(updated) : undefined;
    },

    async deleteSectionAccessRule(id: string): Promise<boolean> {
      // rls_mappings.section_access_id FK was demoted in MSSQL — explicitly cascade.
      // withOwnTransaction: joins the caller's transaction when this runs
      // inside an audited mutation (Kysely refuses nested transaction()).
      return await withOwnTransaction(db, async (trx) => {
        await trx.deleteFrom("rls_mappings").where("section_access_id", "=", id).execute();
        const r = await trx
          .deleteFrom("section_access_rules")
          .where("id", "=", id)
          .executeTakeFirst();
        return Number(r?.numDeletedRows ?? 0) > 0;
      });
    },

    async getRlsMappings(scope?: ScopeContext | null): Promise<RlsMapping[]> {
      let query = db
        .selectFrom("rls_mappings")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "rls_mappings.job_id");
      const rows = await query.execute();
      return rows.map(toRlsMapping);
    },

    async getRlsMappingsByJob(jobId: string): Promise<RlsMapping[]> {
      const rows = await db
        .selectFrom("rls_mappings")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toRlsMapping);
    },

    async getRlsMapping(id: string): Promise<RlsMapping | undefined> {
      const row = await db
        .selectFrom("rls_mappings")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toRlsMapping(row) : undefined;
    },

    async createRlsMapping(mapping: InsertRlsMapping): Promise<RlsMapping> {
      const created = await db
        .insertInto("rls_mappings")
        .values(fromRlsMapping(mapping))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toRlsMapping(created);
    },

    async updateRlsMapping(
      id: string,
      updates: Partial<RlsMapping>,
    ): Promise<RlsMapping | undefined> {
      const set = { ...fromRlsMapping(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("rls_mappings")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toRlsMapping(updated) : undefined;
    },

    async deleteRlsMapping(id: string): Promise<boolean> {
      const r = await db.deleteFrom("rls_mappings").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getLoadScripts(scope?: ScopeContext | null): Promise<LoadScript[]> {
      let query = db
        .selectFrom("load_scripts")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "load_scripts.job_id");
      const rows = await query.execute();
      return rows.map(toLoadScript);
    },

    async getLoadScriptsByJob(jobId: string): Promise<LoadScript[]> {
      const rows = await db
        .selectFrom("load_scripts")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toLoadScript);
    },

    async getLoadScript(id: string): Promise<LoadScript | undefined> {
      const row = await db
        .selectFrom("load_scripts")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toLoadScript(row) : undefined;
    },

    async createLoadScript(script: InsertLoadScript): Promise<LoadScript> {
      const created = await db
        .insertInto("load_scripts")
        .values(fromLoadScript(script))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toLoadScript(created);
    },

    async updateLoadScript(
      id: string,
      updates: Partial<LoadScript>,
    ): Promise<LoadScript | undefined> {
      const set = { ...fromLoadScript(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("load_scripts")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toLoadScript(updated) : undefined;
    },

    async deleteLoadScript(id: string): Promise<boolean> {
      const r = await db.deleteFrom("load_scripts").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getScriptTransformations(scriptId: string): Promise<ScriptTransformation[]> {
      const rows = await db
        .selectFrom("script_transformations")
        .selectAll()
        .where("script_id", "=", scriptId)
        .orderBy("line_number", "asc")
        .execute();
      return rows.map(toScriptTransformation);
    },

    async getScriptTransformation(
      id: string,
    ): Promise<ScriptTransformation | undefined> {
      const row = await db
        .selectFrom("script_transformations")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toScriptTransformation(row) : undefined;
    },

    async createScriptTransformation(
      transformation: InsertScriptTransformation,
    ): Promise<ScriptTransformation> {
      const created = await db
        .insertInto("script_transformations")
        .values(fromScriptTransformation(transformation))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toScriptTransformation(created);
    },

    async updateScriptTransformation(
      id: string,
      updates: Partial<ScriptTransformation>,
    ): Promise<ScriptTransformation | undefined> {
      const updated = await db
        .updateTable("script_transformations")
        .set(fromScriptTransformation(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toScriptTransformation(updated) : undefined;
    },

    async getDataLineage(jobId: string): Promise<DataLineage[]> {
      const rows = await db
        .selectFrom("data_lineage")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("lineage_level", "asc")
        .execute();
      return rows.map(toDataLineage);
    },

    async createDataLineage(lineage: InsertDataLineage): Promise<DataLineage> {
      const created = await db
        .insertInto("data_lineage")
        .values(fromDataLineage(lineage))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toDataLineage(created);
    },

    async getVisualMappings(jobId: string): Promise<VisualMapping[]> {
      const rows = await db
        .selectFrom("visual_mappings")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toVisualMapping);
    },

    async getVisualMapping(id: string): Promise<VisualMapping | undefined> {
      const row = await db
        .selectFrom("visual_mappings")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toVisualMapping(row) : undefined;
    },

    async createVisualMapping(mapping: InsertVisualMapping): Promise<VisualMapping> {
      const created = await db
        .insertInto("visual_mappings")
        .values(fromVisualMapping(mapping))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toVisualMapping(created);
    },

    async updateVisualMapping(
      id: string,
      updates: Partial<VisualMapping>,
    ): Promise<VisualMapping | undefined> {
      const updated = await db
        .updateTable("visual_mappings")
        .set(fromVisualMapping(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toVisualMapping(updated) : undefined;
    },

    async getThemeDefinitions(jobId: string): Promise<ThemeDefinition[]> {
      const rows = await db
        .selectFrom("theme_definitions")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toThemeDefinition);
    },

    async getThemeDefinition(id: string): Promise<ThemeDefinition | undefined> {
      const row = await db
        .selectFrom("theme_definitions")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toThemeDefinition(row) : undefined;
    },

    async createThemeDefinition(theme: InsertThemeDefinition): Promise<ThemeDefinition> {
      const created = await db
        .insertInto("theme_definitions")
        .values(fromThemeDefinition(theme))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toThemeDefinition(created);
    },

    async updateThemeDefinition(
      id: string,
      updates: Partial<ThemeDefinition>,
    ): Promise<ThemeDefinition | undefined> {
      const updated = await db
        .updateTable("theme_definitions")
        .set(fromThemeDefinition(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toThemeDefinition(updated) : undefined;
    },

    async getModelAnalysis(jobId: string): Promise<ModelAnalysis | undefined> {
      const row = await db
        .selectFrom("model_analysis")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("analyzed_at", "desc")
        .executeTakeFirst();
      return row ? toModelAnalysis(row) : undefined;
    },

    async getModelAnalysisById(id: string): Promise<ModelAnalysis | undefined> {
      const row = await db
        .selectFrom("model_analysis")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toModelAnalysis(row) : undefined;
    },

    async createModelAnalysis(analysis: InsertModelAnalysis): Promise<ModelAnalysis> {
      const created = await db
        .insertInto("model_analysis")
        .values(fromModelAnalysis(analysis))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toModelAnalysis(created);
    },

    async updateModelAnalysis(
      id: string,
      updates: Partial<ModelAnalysis>,
    ): Promise<ModelAnalysis | undefined> {
      const updated = await db
        .updateTable("model_analysis")
        .set(fromModelAnalysis(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toModelAnalysis(updated) : undefined;
    },

    async getOptimizationRecommendations(
      analysisId: string,
    ): Promise<OptimizationRecommendation[]> {
      const rows = await db
        .selectFrom("optimization_recommendations")
        .selectAll()
        .where("analysis_id", "=", analysisId)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toOptimizationRecommendation);
    },

    async getOptimizationRecommendation(id: string): Promise<OptimizationRecommendation | undefined> {
      const row = await db
        .selectFrom("optimization_recommendations")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toOptimizationRecommendation(row) : undefined;
    },

    async createOptimizationRecommendation(
      recommendation: InsertOptimizationRecommendation,
    ): Promise<OptimizationRecommendation> {
      const created = await db
        .insertInto("optimization_recommendations")
        .values(fromOptimizationRecommendation(recommendation))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toOptimizationRecommendation(created);
    },

    async updateOptimizationRecommendation(
      id: string,
      updates: Partial<OptimizationRecommendation>,
    ): Promise<OptimizationRecommendation | undefined> {
      const updated = await db
        .updateTable("optimization_recommendations")
        .set(fromOptimizationRecommendation(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toOptimizationRecommendation(updated) : undefined;
    },

    async getRegressionTests(scope?: ScopeContext | null): Promise<RegressionTest[]> {
      let query = db
        .selectFrom("regression_tests")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "regression_tests.job_id");
      const rows = await query.execute();
      return rows.map(toRegressionTest);
    },

    async getRegressionTestsByJob(jobId: string): Promise<RegressionTest[]> {
      const rows = await db
        .selectFrom("regression_tests")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toRegressionTest);
    },

    async getRegressionTest(id: string): Promise<RegressionTest | undefined> {
      const row = await db
        .selectFrom("regression_tests")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toRegressionTest(row) : undefined;
    },

    async createRegressionTest(test: InsertRegressionTest): Promise<RegressionTest> {
      const created = await db
        .insertInto("regression_tests")
        .values(fromRegressionTest(test))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toRegressionTest(created);
    },

    async updateRegressionTest(
      id: string,
      updates: Partial<RegressionTest>,
    ): Promise<RegressionTest | undefined> {
      const set = { ...fromRegressionTest(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("regression_tests")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toRegressionTest(updated) : undefined;
    },

    async deleteRegressionTest(id: string): Promise<boolean> {
      const r = await db.deleteFrom("regression_tests").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },

    async getTestRuns(testId: string): Promise<TestRun[]> {
      const rows = await db
        .selectFrom("test_runs")
        .selectAll()
        .where("test_id", "=", testId)
        .orderBy("run_at", "desc")
        .execute();
      return rows.map(toTestRun);
    },

    async createTestRun(run: InsertTestRun): Promise<TestRun> {
      const created = await db
        .insertInto("test_runs")
        .values(fromTestRun(run))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toTestRun(created);
    },

    async getTestSchedules(scope?: ScopeContext | null): Promise<TestSchedule[]> {
      let query = db
        .selectFrom("test_schedules")
        .selectAll()
        .orderBy("created_at", "desc");
      query = applyJobCollectionScope(query, scope, "test_schedules.job_id");
      const rows = await query.execute();
      return rows.map(toTestSchedule);
    },

    async getTestSchedule(id: string): Promise<TestSchedule | undefined> {
      const row = await db
        .selectFrom("test_schedules")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toTestSchedule(row) : undefined;
    },

    async createTestSchedule(schedule: InsertTestSchedule): Promise<TestSchedule> {
      const created = await db
        .insertInto("test_schedules")
        .values(fromTestSchedule(schedule))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toTestSchedule(created);
    },

    async updateTestSchedule(
      id: string,
      updates: Partial<TestSchedule>,
    ): Promise<TestSchedule | undefined> {
      const set = { ...fromTestSchedule(updates), updated_at: new Date() };
      const updated = await db
        .updateTable("test_schedules")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return updated ? toTestSchedule(updated) : undefined;
    },

    async deleteTestSchedule(id: string): Promise<boolean> {
      const r = await db.deleteFrom("test_schedules").where("id", "=", id).executeTakeFirst();
      return Number(r?.numDeletedRows ?? 0) > 0;
    },
  };
}

