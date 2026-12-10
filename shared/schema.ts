import { z } from "zod";

// ─────────────────────────────────────────────────────────────────────────────
// Enums
// ─────────────────────────────────────────────────────────────────────────────

export const userRoleValues = ["admin", "analyst", "viewer"] as const;
export const userRoleEnum = z.enum(userRoleValues);
export type UserRole = z.infer<typeof userRoleEnum>;

export const jobStatusValues = [
  "pending",
  "claimed",
  "parsing",
  "converting",
  "generating",
  "completed",
  /**
   * Task #129 — sidecar fail-closed terminal status.
   *
   * Set by the worker when a conversion finished structurally
   * (PBIX bytes generated, validation suite produced) **but** at
   * least one configured sidecar fleet (PBIX postprocess and/or
   * visual fidelity) was DOWN at completion time and the deployment
   * is in fail-closed mode (`SIDECAR_FAIL_CLOSED=true`, default in
   * production). The PBIX is still downloadable; analysts must NOT
   * treat it as Power-BI-Desktop-validated. Downstream paths still
   * enqueue the sidecar row, so when the fleet recovers and the
   * sidecar reports a terminal `passed`, the conversion can be
   * promoted back to `completed` via the existing result endpoint.
   */
  "completed_unverified",
  "failed",
] as const;
export const jobStatusEnum = z.enum(jobStatusValues);
export type JobStatus = z.infer<typeof jobStatusEnum>;

export const fileTypeValues = ["qvd", "qvw", "qvf"] as const;
export const fileTypeEnum = z.enum(fileTypeValues);
export type FileType = z.infer<typeof fileTypeEnum>;

export const priorityValues = ["critical", "high", "normal", "low"] as const;
export const priorityEnum = z.enum(priorityValues);
export type Priority = z.infer<typeof priorityEnum>;

export const pbixPostprocessStatusValues = [
  "pending",
  "running",
  "passed",
  "refresh_failed",
  "measure_compile_failed",
  "desktop_open_failed",
  "sidecar_error",
] as const;
export const pbixPostprocessStatusEnum = z.enum(pbixPostprocessStatusValues);
export type PbixPostprocessStatus = z.infer<typeof pbixPostprocessStatusEnum>;

export interface PbixPostprocessJob {
  id: string;
  jobId: string;
  status: PbixPostprocessStatus;
  outputFilePath: string;
  outputFileName: string;
  workerId: string | null;
  claimedAt: Date | null;
  completedAt: Date | null;
  errorMessage: string | null;
  validatedPbixPath: string | null;
  postprocessLog: string | null;
  details: Record<string, unknown> | null;
  attempts: number;
  createdAt: Date;
}

export interface InsertPbixPostprocessJob {
  jobId: string;
  outputFilePath: string;
  outputFileName: string;
}

// =====================================================================
// Task #62 — Visual fidelity smoke test
// =====================================================================

export const visualFidelityStatusValues = [
  "pending",
  "running",
  "passed",
  "partial",
  "render_failed",
  "sidecar_error",
  "no_baseline",
] as const;
export const visualFidelityStatusEnum = z.enum(visualFidelityStatusValues);
export type VisualFidelityStatus = z.infer<typeof visualFidelityStatusEnum>;

export const visualFidelityPageStatusValues = [
  "pending",
  "passed",
  "review",
  "no_baseline",
  "render_failed",
  "diff_failed",
] as const;
export const visualFidelityPageStatusEnum = z.enum(visualFidelityPageStatusValues);
export type VisualFidelityPageStatus = z.infer<typeof visualFidelityPageStatusEnum>;

export const visualBaselineSourceValues = ["qlik_rest", "manual", "unavailable"] as const;
export const visualBaselineSourceEnum = z.enum(visualBaselineSourceValues);
export type VisualBaselineSource = z.infer<typeof visualBaselineSourceEnum>;

export interface VisualBaseline {
  id: string;
  jobId: string;
  sheetId: string;
  sheetName: string;
  imageObjectKey: string;
  width: number | null;
  height: number | null;
  source: VisualBaselineSource;
  capturedAt: Date;
}

export interface VisualFidelityJob {
  id: string;
  jobId: string;
  status: VisualFidelityStatus;
  outputFilePath: string;
  outputFileName: string;
  workerId: string | null;
  claimedAt: Date | null;
  completedAt: Date | null;
  errorMessage: string | null;
  pagesTotal: number | null;
  pagesPassed: number | null;
  pagesReview: number | null;
  renderLog: string | null;
  details: Record<string, unknown> | null;
  attempts: number;
  createdAt: Date;
}

export interface InsertVisualFidelityJob {
  jobId: string;
  outputFilePath: string;
  outputFileName: string;
}

export interface VisualFidelityPage {
  id: string;
  fidelityJobId: string;
  jobId: string;
  pageName: string;
  matchedSheetId: string | null;
  renderObjectKey: string | null;
  baselineObjectKey: string | null;
  heatmapObjectKey: string | null;
  ssimScore: number | null;
  pixelDiffScore: number | null;
  combinedScore: number | null;
  requiresReview: boolean;
  diffStatus: VisualFidelityPageStatus;
  errorMessage: string | null;
  width: number | null;
  height: number | null;
  createdAt: Date;
}

/** Default % similarity threshold below which a page is flagged for review. */
export const VISUAL_FIDELITY_DEFAULT_THRESHOLD = 0.85;

// Task #86 (schema) + Task #106 (orchestrator) — per-measure data-sample
// fidelity comparison.
export type MeasureSampleStatus =
  | "pending"
  | "matched"
  | "mismatched"
  | "qlik_error"
  | "pbix_error"
  | "manual";

export interface MeasureFidelitySample {
  id: string;
  jobId: string;
  measureName: string;
  dimensionSignature: string;
  qlikValue: number | null;
  pbixValue: number | null;
  matchPct: number | null;
  status: MeasureSampleStatus;
  errorMessage: string | null;
  capturedAt: Date;
}

export interface InsertMeasureFidelitySample {
  jobId: string;
  measureName: string;
  dimensionSignature: string;
  qlikValue?: number | null;
  pbixValue?: number | null;
  matchPct?: number | null;
  status: MeasureSampleStatus;
  errorMessage?: string | null;
}

/**
 * Aggregate emitted by `getMeasureFidelityAggregate(jobId)` and
 * surfaced on the visual-fidelity by-conversion API response so the UI
 * badge can render "Measured: N% visual / M% data".
 *
 * `dataMatchPct = matched / (matched + mismatched)`; null when no
 * comparable samples exist (all rows were errors or there are no
 * samples yet for the job).
 */
export interface MeasureFidelityAggregate {
  total: number;
  matched: number;
  mismatched: number;
  qlikErrors: number;
  pbixErrors: number;
  manual: number;
  dataMatchPct: number | null;
}

export const terminalReasonValues = ["error", "crashed", "exhausted", "cancelled"] as const;
export const terminalReasonEnum = z.enum(terminalReasonValues);
export type TerminalReason = z.infer<typeof terminalReasonEnum>;

export const auditActionValues = [
  "file_uploaded",
  "conversion_started",
  "conversion_progress",
  "conversion_completed",
  "conversion_completed_unverified",
  "conversion_failed",
  "file_downloaded",
  "file_deleted",
  "ai_credentials_updated",
  "ai_credentials_cleared",
  "data_sources_discovered",
  "validation_suite_generated",
  "validation_suite_regenerated",
  "visuals_translated",
  "admin_created",
  "watcher_ingested",
  "qvd_registry_changed",
  "qvd_registry_validated",
  "qvd_registry_drift_detected",
  "ai_suggestion_proposed",
  "ai_suggestion_accepted",
  "ai_suggestion_rejected",
  "branding_theme_updated",
  "branding_theme_cleared",
  "measure_naming_updated",
  "measure_naming_cleared",
  "ad_domain_updated",
  "ad_domain_cleared",
  "section_access_translated",
  "pbix_postprocess_enqueued",
  "pbix_postprocess_claimed",
  "pbix_postprocess_completed",
  "pbix_postprocess_failed",
  "visual_baseline_uploaded",
  "visual_baseline_cleared",
  "visual_fidelity_enqueued",
  "visual_fidelity_claimed",
  "visual_fidelity_completed",
  "visual_fidelity_failed",
  "visual_fidelity_threshold_updated",
  "conversion_requeued",
  "conversion_requeue_evaluated",
  "migration_forward_only_approved",
  "blob_encrypted",
  "blob_decrypt_failed",
  "blob_backfill_encrypted",
  "kek_rotation_started",
  "kek_rotation_progress",
  "kek_rotation_completed",
  "kek_rotation_failed",
  "secret_rotated",
  "ai_outbound_blocked",
  "ai_outbound_redacted",
  "ai_outbound_consented",
  "phi_outbound_policy_changed",
  "conversion_submitted",
  "conversion_reviewed",
  "conversion_approved",
  "conversion_rejected",
  "abac_scope_denied",
  "user_scope_updated",
  "lineage_emitted",
  "lineage_dispatch_failed",
  "measure_fidelity_settings_updated",
  "measure_fidelity_run",
  "bucket_encryption_audit",
  "incremental_refresh_defaults_updated",
  "incremental_refresh_defaults_cleared",
  "storage_mode_decisions_updated",
  "quota_exceeded",
  "quota_set",
  "quota_cleared",
  "chargeback_emitted",
  "group_role_mapping_changed",
  "autopilot_advanced",
  "autopilot_config_changed",
  "user_invited",
  "user_invite_accepted",
  "user_invite_revoked",
  "governance_record_created",
  "governance_record_updated",
  "governance_record_deleted",
  "auth_settings_changed",
  "retention_purged",
  "demo_data_seeded",
  "demo_data_removed",
] as const;
export const auditActionEnum = z.enum(auditActionValues);
export type AuditAction = z.infer<typeof auditActionEnum>;

export const dataSourceTypeValues = [
  "sql_server",
  "oracle",
  "postgresql",
  "mysql",
  "rest_api",
  "odbc",
  "qvd_file",
  "excel",
  "sharepoint",
  "other",
] as const;
export const dataSourceTypeEnum = z.enum(dataSourceTypeValues);
export type DataSourceType = z.infer<typeof dataSourceTypeEnum>;

export const credentialStatusValues = ["configured", "pending", "expired", "not_required"] as const;
export const credentialStatusEnum = z.enum(credentialStatusValues);
export type CredentialStatus = z.infer<typeof credentialStatusEnum>;

export const expressionTypeValues = [
  "set_analysis",
  "aggregation",
  "variable",
  "script",
  "calculated_field",
  "master_item",
] as const;
export const expressionTypeEnum = z.enum(expressionTypeValues);
export type ExpressionTypeEnum = z.infer<typeof expressionTypeEnum>;

export const translationStatusValues = [
  "translated",
  "needs_review",
  "manual_required",
  "not_translatable",
] as const;
export const translationStatusEnum = z.enum(translationStatusValues);
export type TranslationStatus = z.infer<typeof translationStatusEnum>;

export const phaseStatusValues = [
  "planning",
  "in_progress",
  "validation",
  "completed",
  "on_hold",
] as const;
export const phaseStatusEnum = z.enum(phaseStatusValues);
export type PhaseStatus = z.infer<typeof phaseStatusEnum>;

export const signoffStatusValues = ["pending", "approved", "rejected", "conditional"] as const;
export const signoffStatusEnum = z.enum(signoffStatusValues);
export type SignoffStatus = z.infer<typeof signoffStatusEnum>;

export const integrationTypeValues = [
  "qlik_cloud",
  "qlik_sense_enterprise",
  "power_bi",
] as const;
export const integrationTypeEnum = z.enum(integrationTypeValues);
export type IntegrationType = z.infer<typeof integrationTypeEnum>;

export const connectionStatusValues = [
  "connected",
  "disconnected",
  "error",
  "testing",
] as const;
export const connectionStatusEnum = z.enum(connectionStatusValues);
export type ConnectionStatus = z.infer<typeof connectionStatusEnum>;

export const deploymentStatusValues = [
  "pending",
  "uploading",
  "processing",
  "completed",
  "failed",
] as const;
export const deploymentStatusEnum = z.enum(deploymentStatusValues);
export type DeploymentStatus = z.infer<typeof deploymentStatusEnum>;

export const validationTypeValues = [
  "row_count",
  "aggregation",
  "kpi",
  "distinct_count",
  "null_check",
  "range_check",
  "custom_query",
] as const;
export const validationTypeEnum = z.enum(validationTypeValues);
export type ValidationType = z.infer<typeof validationTypeEnum>;

export const validationStatusValues = [
  "pending",
  "running",
  "passed",
  "failed",
  "warning",
  "error",
] as const;
export const validationStatusEnum = z.enum(validationStatusValues);
export type ValidationStatus = z.infer<typeof validationStatusEnum>;

export const sectionAccessTypeValues = [
  "user",
  "group",
  "ntname",
  "userid",
  "omit",
  "reduction",
] as const;
export const sectionAccessTypeEnum = z.enum(sectionAccessTypeValues);
export type SectionAccessType = z.infer<typeof sectionAccessTypeEnum>;

export const rlsConversionStatusValues = [
  "converted",
  "needs_review",
  "manual_required",
  "incompatible",
] as const;
export const rlsConversionStatusEnum = z.enum(rlsConversionStatusValues);
export type RlsConversionStatus = z.infer<typeof rlsConversionStatusEnum>;

export const scriptTypeValues = ["qvs", "qvw_script", "qvf_script", "inline"] as const;
export const scriptTypeEnum = z.enum(scriptTypeValues);
export type ScriptType = z.infer<typeof scriptTypeEnum>;

export const transformationTypeValues = [
  "load",
  "join",
  "concatenate",
  "mapping",
  "inline",
  "resident",
  "preceding",
  "qualify",
  "drop",
  "rename",
  "applymap",
  "interval_match",
  "generic",
  "crosstable",
  "hierarchy",
] as const;
export const transformationTypeEnum = z.enum(transformationTypeValues);
export type TransformationType = z.infer<typeof transformationTypeEnum>;

export const transformationConversionStatusValues = [
  "converted",
  "partial",
  "manual_required",
  "not_supported",
] as const;
export const transformationConversionStatusEnum = z.enum(transformationConversionStatusValues);
export type TransformationConversionStatus = z.infer<typeof transformationConversionStatusEnum>;

export const qlikChartTypeValues = [
  "bar_chart",
  "line_chart",
  "combo_chart",
  "pie_chart",
  "scatter_chart",
  "treemap",
  "pivot_table",
  "straight_table",
  "kpi",
  "gauge",
  "text_object",
  "list_box",
  "filter_pane",
  "button",
  "container",
  "map",
  "waterfall",
  "boxplot",
  "distribution_plot",
  "histogram",
  "mekko_chart",
  "custom_extension",
] as const;
export const qlikChartTypeEnum = z.enum(qlikChartTypeValues);
export type QlikChartType = z.infer<typeof qlikChartTypeEnum>;

export const powerbiVisualTypeValues = [
  "clusteredBarChart",
  "clusteredColumnChart",
  "stackedBarChart",
  "stackedColumnChart",
  "lineChart",
  "areaChart",
  "lineStackedColumnComboChart",
  "pieChart",
  "donutChart",
  "scatterChart",
  "treemap",
  "matrix",
  "table",
  "card",
  "multiRowCard",
  "gauge",
  "textbox",
  "slicer",
  "shape",
  "azureMap",
  "filledMap",
  "arcgisMap",
  "waterfallChart",
  "boxWhisker",
  "ribbon",
  "funnel",
  "decompositionTree",
  "keyInfluencers",
  "customVisual",
  "actionButton",
  "bookmarkNavigator",
] as const;
export const powerbiVisualTypeEnum = z.enum(powerbiVisualTypeValues);
export type PowerbiVisualType = z.infer<typeof powerbiVisualTypeEnum>;

export const recommendationTypeValues = [
  "star_schema",
  "aggregation_table",
  "column_removal",
  "measure_optimization",
  "relationship_fix",
  "calculated_to_measure",
  "data_type_change",
  "index_suggestion",
  "partition_suggestion",
  "incremental_refresh",
  "query_folding",
] as const;
export const recommendationTypeEnum = z.enum(recommendationTypeValues);
export type RecommendationType = z.infer<typeof recommendationTypeEnum>;

export const recommendationPriorityValues = ["critical", "high", "medium", "low"] as const;
export const recommendationPriorityEnum = z.enum(recommendationPriorityValues);
export type RecommendationPriority = z.infer<typeof recommendationPriorityEnum>;

export const testTypeValues = [
  "kpi_comparison",
  "row_count",
  "aggregation_match",
  "visual_comparison",
  "query_result",
  "data_quality",
] as const;
export const testTypeEnum = z.enum(testTypeValues);
export type TestType = z.infer<typeof testTypeEnum>;

export const scheduleFrequencyValues = ["once", "hourly", "daily", "weekly", "monthly"] as const;
export const scheduleFrequencyEnum = z.enum(scheduleFrequencyValues);
export type ScheduleFrequency = z.infer<typeof scheduleFrequencyEnum>;

export const roiTrackingTypeValues = [
  "hours_saved",
  "license_cost",
  "resource_utilization",
  "custom",
] as const;
export const roiTrackingTypeEnum = z.enum(roiTrackingTypeValues);
export type RoiTrackingType = z.infer<typeof roiTrackingTypeEnum>;

export const certificationStatusValues = [
  "pending",
  "in_review",
  "approved",
  "rejected",
  "expired",
] as const;
export const certificationStatusEnum = z.enum(certificationStatusValues);
export type CertificationStatus = z.infer<typeof certificationStatusEnum>;

export const riskLevelValues = ["critical", "high", "medium", "low", "minimal"] as const;
export const riskLevelEnum = z.enum(riskLevelValues);
export type RiskLevel = z.infer<typeof riskLevelEnum>;

export const communicationTypeValues = [
  "notification",
  "announcement",
  "go_live_checklist",
  "training_schedule",
  "status_update",
] as const;
export const communicationTypeEnum = z.enum(communicationTypeValues);
export type CommunicationType = z.infer<typeof communicationTypeEnum>;

export const communicationStatusValues = [
  "draft",
  "scheduled",
  "sent",
  "completed",
  "cancelled",
] as const;
export const communicationStatusEnum = z.enum(communicationStatusValues);
export type CommunicationStatus = z.infer<typeof communicationStatusEnum>;

export const trainingStatusValues = ["scheduled", "in_progress", "completed", "cancelled"] as const;
export const trainingStatusEnum = z.enum(trainingStatusValues);
export type TrainingStatus = z.infer<typeof trainingStatusEnum>;

export const exportTypeValues = [
  "pbix",
  "pdf",
  "excel",
  "html_slides",
  "readme",
  "bulk_download",
] as const;
export const exportTypeEnum = z.enum(exportTypeValues);
export type ExportType = z.infer<typeof exportTypeEnum>;

export const sourceSystemCategoryValues = [
  "database",
  "cloud_app",
  "file_source",
  "external_provider",
] as const;
export const sourceSystemCategoryEnum = z.enum(sourceSystemCategoryValues);
export type SourceSystemCategory = z.infer<typeof sourceSystemCategoryEnum>;

export const connectionMethodValues = [
  "native_connector",
  "gateway_required",
  "custom_api",
  "file_import",
  "dataflow",
  "not_supported",
  "unknown",
] as const;
export const connectionMethodEnum = z.enum(connectionMethodValues);
export type ConnectionMethod = z.infer<typeof connectionMethodEnum>;

export const migrationReadinessValues = [
  "ready",
  "needs_gateway",
  "needs_development",
  "not_compatible",
  "unknown",
] as const;
export const migrationReadinessEnum = z.enum(migrationReadinessValues);
export type MigrationReadiness = z.infer<typeof migrationReadinessEnum>;

export const lineageNodeTypeValues = [
  "source_system",
  "source_table",
  "qvd_file",
  "intermediate_table",
  "dashboard",
  "visualization",
  "power_bi_dataset",
  "power_bi_report",
] as const;
export const lineageNodeTypeEnum = z.enum(lineageNodeTypeValues);
export type LineageNodeType = z.infer<typeof lineageNodeTypeEnum>;

export const chatMessageRoleValues = ["user", "assistant", "system"] as const;
export const chatMessageRoleEnum = z.enum(chatMessageRoleValues);
export type ChatMessageRole = z.infer<typeof chatMessageRoleEnum>;

export const alertSeverityValues = ["info", "warning", "critical"] as const;
export const alertSeverityEnum = z.enum(alertSeverityValues);
export type AlertSeverity = z.infer<typeof alertSeverityEnum>;

export const alertStatusValues = ["active", "acknowledged", "resolved", "dismissed"] as const;
export const alertStatusEnum = z.enum(alertStatusValues);
export type AlertStatus = z.infer<typeof alertStatusEnum>;

export const alertTypeValues = [
  "stalled_job",
  "failed_job",
  "approaching_deadline",
  "high_complexity",
  "data_quality_issue",
  "performance_degradation",
  "capacity_warning",
  "compliance_risk",
] as const;
export const alertTypeEnum = z.enum(alertTypeValues);
export type AlertType = z.infer<typeof alertTypeEnum>;

export const wizardStatusValues = ["in_progress", "completed", "abandoned"] as const;
export const wizardStatusEnum = z.enum(wizardStatusValues);
export type WizardStatus = z.infer<typeof wizardStatusEnum>;

export const migrationStageValues = [
  "discovery",
  "assessment",
  "planning",
  "conversion",
  "validation",
  "deployment",
  "adoption",
  "completed",
] as const;
export const migrationStageEnum = z.enum(migrationStageValues);
export type MigrationStage = z.infer<typeof migrationStageEnum>;

export const confidenceLevelValues = ["high", "medium", "low", "manual"] as const;
export const confidenceLevelEnum = z.enum(confidenceLevelValues);
export type ConfidenceLevel = z.infer<typeof confidenceLevelEnum>;

export const aiRecommendationTypeValues = [
  "next_step",
  "tool_suggestion",
  "optimization",
  "risk_mitigation",
  "best_practice",
  "pattern_match",
] as const;
export const aiRecommendationTypeEnum = z.enum(aiRecommendationTypeValues);
export type AiRecommendationType = z.infer<typeof aiRecommendationTypeEnum>;

export const aiRecommendationPriorityValues = ["high", "medium", "low"] as const;
export const aiRecommendationPriorityEnum = z.enum(aiRecommendationPriorityValues);
export type AiRecommendationPriority = z.infer<typeof aiRecommendationPriorityEnum>;

export const activityTypeValues = [
  "job_created",
  "job_completed",
  "job_failed",
  "expression_converted",
  "validation_passed",
  "validation_failed",
  "comment_added",
  "approval_requested",
  "approval_granted",
  "approval_rejected",
  "deployment_started",
  "deployment_completed",
  "stage_changed",
  "team_member_added",
  "document_exported",
] as const;
export const activityTypeEnum = z.enum(activityTypeValues);
export type ActivityType = z.infer<typeof activityTypeEnum>;

export const approvalStageValues = [
  "technical_review",
  "business_validation",
  "security_review",
  "final_approval",
] as const;
export const approvalStageEnum = z.enum(approvalStageValues);
export type ApprovalStage = z.infer<typeof approvalStageEnum>;

export const approvalStatusValues = [
  "pending",
  "in_review",
  "approved",
  "rejected",
  "changes_requested",
] as const;
export const approvalStatusEnum = z.enum(approvalStatusValues);
export type ApprovalStatus = z.infer<typeof approvalStatusEnum>;

export const taskPriorityValues = ["urgent", "high", "medium", "low"] as const;
export const taskPriorityEnum = z.enum(taskPriorityValues);
export type TaskPriority = z.infer<typeof taskPriorityEnum>;

export const taskStatusValues = ["todo", "in_progress", "blocked", "completed", "cancelled"] as const;
export const taskStatusEnum = z.enum(taskStatusValues);
export type TaskStatus = z.infer<typeof taskStatusEnum>;

export const templateCategoryValues = [
  "sales_dashboard",
  "financial_reporting",
  "healthcare_analytics",
  "supply_chain",
  "hr_analytics",
  "marketing",
  "operations",
  "executive",
  "custom",
] as const;
export const templateCategoryEnum = z.enum(templateCategoryValues);
export type TemplateCategory = z.infer<typeof templateCategoryEnum>;

// ─────────────────────────────────────────────────────────────────────────────
// Domain interfaces (formerly JSON column shapes)
// ─────────────────────────────────────────────────────────────────────────────

export interface ConversionReport {
  summary: {
    totalFields: number;
    convertedFields: number;
    warningsCount: number;
    errorsCount: number;
    recordsProcessed: number;
  };
  qvdMetadata?: {
    tableName: string;
    creator: string;
    creationTime: string;
    recordCount: number;
    fieldCount: number;
    /** Original Qlik load script (QVW/QVF only). Drives Task #13 Power Query M emission. */
    loadScript?: string;
    /**
     * Task #412 — sha256 hex of the uploaded source file's bytes, stamped by
     * the worker while it holds the parse buffer. For standalone .qvd uploads
     * this fingerprints the QVD itself (name-collision detection compares it
     * across same-named uploads); for QVW/QVF it fingerprints the app file.
     * Absent on reports written before the field existed.
     */
    sourceSha256?: string;
    /** Inline expressions extracted from the QVD/QVW header. */
    expressions?: Array<{ name: string; expression: string; comment?: string }>;
    /** Parsed Qlik sheets/objects (QVF zip path) — drives Task #24 visual translator. */
    qlikSheets?: unknown;
  };
  /**
   * Task #24 — per-visual translation outcomes from the visual translator.
   * Populated by the worker after `translateVisuals(...)`. Absent when no
   * Qlik sheets were available to translate.
   */
  visualSummary?: {
    counts: { translated: number; placeholder: number; total: number };
    /**
     * Count of visual-driven measures registered as verbatim Qlik fallbacks
     * (untranslated placeholders returning BLANK()). Non-zero ⇒ manual DAX
     * required; surfaced so these are never silently credited as translated.
     */
    fallbackMeasureCount?: number;
    outcomes: Array<{
      qlikObjectId: string;
      sheetName: string;
      title: string;
      qlikChartType: string;
      powerbiVisualType: string;
      status: "translated" | "placeholder";
      confidence: number;
      reason?: string;
      notes: string[];
    }>;
  };
  /**
   * Task #13 — per-table M-emission fidelity. Populated by the worker after
   * `analyzeLoadScriptFidelity(loadScript)`. Absent when no load script was
   * available (legacy `Table.FromRows` path).
   */
  mFidelity?: {
    tables: Array<{
      tableName: string;
      fidelity: "real" | "placeholder" | "manual_review";
      sourceKind: string;
      reason?: string;
      /**
       * Task #388 — how this table reference arrived: a bare .qvd upload
       * (`standalone_upload`) or a statement inside an app's load script
       * (`in_app_load`). ABSENT on reports stamped before the provenance
       * work — readers must render "unknown", never guess.
       */
      provenance?: "standalone_upload" | "in_app_load";
      /** Basename of the .qvd file for QVD-kind rows (drives guidance + UI copy). */
      qvdBasename?: string;
      /**
       * Task #388 — producer-aware guidance for placeholder QVD rows.
       * Structured facts only (labels live client-side): a pending registry
       * suggestion covers this QVD, a converted job's script STOREs it, or
       * the QVD header names its producing app.
       */
      guidance?: {
        kind:
          | "suggestion_pending"
          | "produced_by_job"
          | "produced_by_app"
          // Task #417 — two or more registry mappings tie for this QVD and
          // the estate's evidence can't tell them apart. The conversion
          // did NOT bind (placeholder), and `ambiguousPatterns` lists the
          // contenders so the admin knows exactly what to pin.
          | "registry_ambiguous";
        producerJobId?: string;
        producerJobName?: string;
        producerApp?: string;
        suggestionConfidence?: string;
        /** registry_ambiguous only: display identity of each contender. */
        ambiguousPatterns?: string[];
      };
    }>;
    dataSources: Array<{
      name: string;
      type: string;
      kind: string;
      connectionName?: string;
      sourceTable?: string;
      schema?: string;
      filePath?: string;
      requiresManualCompletion?: boolean;
      reason?: string;
      /**
       * Deployment-manifest fields (2026-08-20) — populated for sources
       * whose real upstream identity is known at analysis time (QVD
       * registry bindings expose server/database/dsn; every real emission
       * exposes its shared parameter names). ABSENT on reports stamped
       * earlier — readers must degrade honestly, never fabricate.
       */
      upstreamKind?: string;
      server?: string;
      database?: string;
      dsn?: string;
      tnsName?: string;
      /** Oracle Easy Connect service (paired with `server` when no TNS name). */
      serviceName?: string;
      registryBound?: boolean;
      /**
       * Task #417 — how the registry binding matched: "path_fingerprint"
       * (content hash verified), "path" (pinned dir compatible with the
       * observed origin), or "basename" (matched by name only — the legacy
       * label). ABSENT on reports stamped before composite identity.
       */
      registryMatchedBy?: string;
      parameterNames?: string[];
    }>;
    /**
     * `manualReview` is absent on reports stamped before the Task #20
     * WHERE-translation work — readers must treat undefined as "derive from
     * `tables` or 0", never assume it exists.
     */
    counts: { real: number; placeholder: number; manualReview?: number };
    /** Bounded load-script parser evidence; absent on legacy reports. */
    parserDiagnostics?: Array<{
      code: string;
      message: string;
      tableName?: string;
    }>;
    parserVersion?: string;
    truncated?: boolean;
    requiresManualReview?: boolean;
  };
  expressionConversions?: Array<{
    original: string;
    converted: string;
    type: "set_analysis" | "script" | "expression";
    status: "success" | "warning" | "manual_review";
    notes?: string;
  }>;
  /**
   * Task #85 — Power BI model-extension detector findings stamped by
   * the worker behind the `PBIX_MODEL_V2` flag. Surfaces three v1
   * fidelity gaps as analyst guidance:
   *   - incremental-refresh candidate fact tables (Premium SKU note)
   *   - cyclic-group → Field Parameter candidates
   *   - calendar-island → USERELATIONSHIP candidates
   * Detection-only in v1; full IR/emitter wiring (RangeStart/RangeEnd
   * parameters in M, Field Parameter table generation, USERELATIONSHIP-
   * wrapped measures) lands with the eventual "promote V2 to default"
   * PR per the #82/#83/#84 V2 rollout pattern.
   */
  modelExtensions?: {
    incrementalRefresh: Array<{
      tableName: string;
      dateColumn: string;
      sourceKind: string;
      recommendedWindow: { historyYears: number; incrementalDays: number };
      premiumRequired: true;
      rationale: string;
    }>;
    cyclicGroups: Array<{
      sheetName: string;
      qlikObjectId: string;
      inferredChoices: string[];
      qlikExpression: string;
      rationale: string;
    }>;
    calendarIslands: Array<{
      factTable: string;
      dateColumns: string[];
      candidateCalendarTables: string[];
      rationale: string;
    }>;
    counts: {
      incrementalRefresh: number;
      cyclicGroups: number;
      calendarIslands: number;
    };
  };
  /**
   * Task #54: per-job tally of expression translation outcomes so the
   * Expressions tab can show "47 auto-translated · 3 flagged" tiles +
   * a per-reason breakdown without re-walking `expressionConversions`
   * client-side. `flaggedReasons` is keyed by `[reason:KEY]` token from
   * the translator; humanized via `SET_ANALYSIS_REASON_LABELS`.
   */
  expressionFidelity?: {
    total: number;
    autoTranslated: number;
    flagged: number;
    flaggedReasons: Record<string, number>;
  };
  /**
   * Task #59 — measure naming convention plan stamped by the worker.
   * Each entry shows the convention's resolved name + Display Folder
   * for one measure plus where the value came from (`convention` /
   * `override` / `default`). The Expressions tab renders this so
   * analysts can see what the PBIX will contain BEFORE downloading.
   */
  measureNaming?: {
    convention: { configured: boolean; version: string };
    applied: Array<{
      originalName: string;
      /**
       * Source table the measure belongs to. Persisted so that
       * `PUT /api/jobs/:id/measure-overrides` can recompute the
       * preview without losing `{TableName}` context.
       */
      sourceTable?: string;
      name: string;
      displayFolder?: string;
      source: "convention" | "override" | "default";
      reason?: string;
    }>;
  };
  /**
   * Task #59 — per-job manual overrides keyed by the original Qlik
   * measure name. Either `name` or `displayFolder` (or both) may be
   * set. Wins over `measureNaming.convention` at PBIX-emit time.
   * Empty object = no overrides.
   */
  measureOverrides?: Record<string, { name?: string; displayFolder?: string }>;
  /**
   * Task #132 — per-job confirmations for the incremental-refresh
   * candidates surfaced under `modelExtensions.incrementalRefresh`.
   * Keyed by `tableName`. When `confirmed: true`, the next regenerate
   * (download path) wraps the table's partition M with the
   * RangeStart/RangeEnd `Table.SelectRows` filter and stamps a TOM
   * `refreshPolicy` with the chosen window.
   */
  incrementalRefreshDecisions?: Record<
    string,
    {
      confirmed: boolean;
      dateColumn: string;
      historyYears: number;
      incrementalDays: number;
    }
  >;
  /**
   * Task #133 — per-table DirectQuery / Composite mode recommendations
   * surfaced by `recommendStorageModes(...)`. Each entry pairs the
   * detected source kind + row count with the recommender's
   * `import` | `direct_query` | `dual` choice plus any non-foldable
   * transformations the analyst must resolve before shipping the PBIX
   * in DirectQuery / Composite mode. The UI renders this list with a
   * per-table override radio; the analyst's choices land in
   * `storageModeDecisions` below and are stamped onto partition `mode`
   * at PBIX-emit time.
   */
  storageModeRecommendations?: Array<{
    tableName: string;
    recommendedMode: "import" | "direct_query" | "dual";
    sourceKind: string;
    recordCount: number | null;
    reasonCode: string;
    rationale: string;
    foldingWarnings: string[];
  }>;
  /**
   * Task #133 — analyst-confirmed per-table storage mode decisions.
   * Keyed by `tableName`. When set to `direct_query` or `dual`, the
   * next regenerate (download path) stamps the table's partition
   * `mode` accordingly so Power BI Desktop opens the published model
   * in the chosen storage mode. Tables absent from this map fall back
   * to the historical default (`import`).
   */
  storageModeDecisions?: Record<
    string,
    { mode: "import" | "direct_query" | "dual" }
  >;
  dataTypeMapping?: Array<{
    sourceField: string;
    sourceType: string;
    targetField: string;
    targetType: string;
    sourceTypeMapping?: import("./sourceTypeMapping").SourceTypeMappingResult;
  }>;
  /**
   * Bounded manual-review evidence for fields whose source type is unknown.
   * The count covers every unknown field even when `entries` is truncated.
   */
  sourceTypeDiagnostics?: import("./sourceTypeMapping").SourceTypeDiagnostics;
  /**
   * Task #57 — auto-detected Power BI relationships mined from the Qlik
   * load script. Populated by the worker after `detectRelationships(...)`.
   * Absent when no load script was available (legacy QVD-only path).
   * `flagged[]` lists fields shared by 3+ tables (ambiguous — analyst
   * must pick the canonical link). `counts.detected` excludes flagged.
   */
  relationships?: {
    detected: Array<{
      fromTable: string;
      fromColumn: string;
      toTable: string;
      toColumn: string;
      cardinality: "manyToOne" | "oneToMany" | "oneToOne";
      crossFilter: "single" | "both";
      isActive: boolean;
      confidence: "high" | "medium" | "low";
      rule: string;
      notes?: string;
    }>;
    flagged: Array<{
      field: string;
      tables: string[];
      reason: string;
      requiresManualReview: true;
    }>;
    counts: { detected: number; flagged: number; requiresManualReview: number };
    diagnostics?: Array<{
      code: string;
      message: string;
      table?: string;
      field?: string;
      requiresManualReview: true;
    }>;
    truncated?: boolean;
    parserVersion?: string;
  };
  /**
   * Task #60 — per-job tally of Section Access → RLS translation
   * outcomes. Stamped by the worker via `translateMany(...)` so the
   * Security tab can render counts (translated / needs-review /
   * manual / incompatible) and the active AD-domain config without
   * re-walking `rls_mappings`.
   */
  /**
   * Task #61 — Windows postprocess sidecar status. Stamped on the
   * conversion report after the sidecar reports a terminal result so
   * the UI can render a badge ("Power BI Desktop refresh: passed /
   * failed") without a second round-trip. Absent when no sidecar
   * has been configured / no postprocess job has been enqueued.
   */
  pbixPostprocess?: {
    status: PbixPostprocessStatus;
    completedAt: string | null;
    errorMessage?: string | null;
    durationMs?: number | null;
  };
  /**
   * Task #62 — per-page visual fidelity smoke test summary. Stamped
   * after the Windows render sidecar reports a terminal result so the
   * Visual fidelity tab can render counts + page rows without a
   * second round-trip. Absent when no sidecar / no baseline is
   * available.
   */
  /**
   * Task #129 — sidecar fail-closed validation skip stamp. Present
   * only when the worker completed a conversion while at least one
   * configured sidecar fleet was DOWN and the deployment is in
   * fail-closed mode (`SIDECAR_FAIL_CLOSED=true`, default in prod).
   * The matching `conversion_jobs.status` is `completed_unverified`,
   * not `completed`, and the conversion-report UI surfaces a
   * "PBIX validation: SKIPPED — sidecar fleet down" banner. The
   * downstream sidecar rows are still enqueued, so when the fleet
   * recovers and the sidecar reports `passed`, the result endpoint
   * promotes the conversion back to `completed`.
   */
  sidecarValidation?: {
    skipped: true;
    reason: "sidecar_fleet_down";
    /** Names of the fleets that were DOWN at completion time. */
    downFleets: Array<"pbix_postprocess" | "visual_fidelity">;
    /** ISO timestamp of when the worker made the fail-closed decision. */
    decidedAt: string;
    /** Threshold (ms) used by the fleet-down predicate. */
    thresholdMs: number;
  };
  visualFidelity?: {
    status: VisualFidelityStatus;
    threshold: number;
    pagesTotal: number;
    pagesPassed: number;
    pagesReview: number;
    completedAt: string | null;
    errorMessage?: string | null;
    /**
     * Per-page summary so analyst tooling and downstream consumers can
     * see which Power BI pages dropped below the threshold (the
     * `requires_visual_review` flag) without a second round-trip to
     * `/api/visual-fidelity/jobs/by-conversion/:id`. Always present
     * after a terminal sidecar result, even when empty.
     */
    pages: Array<{
      pageName: string;
      diffStatus: VisualFidelityPageStatus;
      combinedScore: number | null;
      requiresVisualReview: boolean;
    }>;
  };
  sectionAccessTranslation?: {
    adDomain: { defaultDomain: string; upnSuffix: string | null; aliases: number };
    counts: {
      total: number;
      converted: number;
      needsReview: number;
      manualRequired: number;
      incompatible: number;
    };
    perBranch: Record<
      "user" | "group" | "ntname" | "admin" | "reduction" | "omit" | "empty",
      number
    >;
    perRole: Array<{
      roleName: string;
      tableName: string;
      branch: "user" | "group" | "ntname" | "admin" | "reduction" | "omit" | "empty";
      conversionStatus: "converted" | "needs_review" | "manual_required" | "incompatible";
      confidenceScore: number;
      warnings: string[];
      omittedColumns: Array<{ table: string; column: string }>;
    }>;
  };
  /**
   * Task #245 — time-intelligence Date-table advisory. Present ONLY when a
   * marked Date table is actually emitted (a fact date column exists AND a
   * translated measure references `DateTable[Date]`). Surfaces the honest
   * refresh-time risk: the calendar range is derived from the fact's real
   * min/max date at refresh, but if that column is missing/renamed/all-null
   * the M silently falls back to a fixed window and any time-intelligence
   * over data outside that window is blank. `needsReview` is scoped to THIS
   * block — it deliberately does NOT feed `summary.warningsCount` or the
   * job's terminal status (the emitted DAX is otherwise valid), so the
   * signal stays specific instead of flagging every time-intel conversion.
   */
  timeIntelligence?: {
    dateTable: {
      /** The generated marked Date table name (always `DateTable`). */
      name: string;
      /** Fact query the calendar range is derived from at refresh. */
      factTable: string;
      /** Fact date column the range derivation reads. */
      dateColumn: string;
      /** Fixed daily range used when refresh-time derivation fails. */
      fixedWindow: { startYear: number; endYear: number };
    };
    rangeDerivation: "fact_min_max_with_fixed_fallback";
    warnings: string[];
    needsReview: boolean;
  };
}

export interface DashboardStats {
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  pendingJobs: number;
  totalFilesProcessed: number;
  totalRecordsConverted: number;
  successRate: number;
  avgConversionTime: number;
  jobsByPriority: {
    critical: number;
    high: number;
    normal: number;
    low: number;
  };
  recentActivity: Array<{
    date: string;
    completed: number;
    failed: number;
  }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Users / Identity
// ─────────────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  username: string;
  password: string;
  role: UserRole;
  email: string | null;
  department: string | null;
  /**
   * Task #77 — ABAC scope. `null` means "no restriction" (admin-equivalent
   * scope; admins always evaluate as `null`). An empty array means
   * "no allowed values" (deny-all). Populated from SSO claims on each
   * sign-in via `OIDC_DEPARTMENT_CLAIM` / `SAML_DEPARTMENT_ATTRIBUTE`.
   */
  departmentAllowlist: string[] | null;
  /**
   * Task #77 — ABAC data-class scope. `null` means "no restriction".
   * Populated from `OIDC_DATA_CLASS_CLAIM` / `SAML_DATA_CLASS_ATTRIBUTE`
   * with sensible defaults (analysts default to `["deidentified"]`,
   * admins to `null`, viewers to `["deidentified"]`).
   */
  dataClassAllowlist: DataClass[] | null;
  /**
   * Task #77 round-4 (migration 0024) — durable admin override flag.
   * `true` means a manual `PATCH /api/admin/users/:id/scope` set the
   * allowlists; `provisionUserFromOidc` skips its scope re-sync until
   * an admin clears the flag. `false` (default) means SSO claims
   * remain authoritative on every sign-in.
   */
  scopeOverridden: boolean;
  createdAt: Date;
}

export const insertUserSchema = z.object({
  username: z.string(),
  password: z.string(),
  role: userRoleEnum.optional(),
  email: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  departmentAllowlist: z.array(z.string()).nullable().optional(),
  dataClassAllowlist: z.array(z.enum(["deidentified", "limited_dataset", "phi"])).nullable().optional(),
});
export type InsertUser = z.infer<typeof insertUserSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Task #279 — Admin-managed one-time invite links.
// ─────────────────────────────────────────────────────────────────────────────

export const invitationStatusValues = ["pending", "accepted", "expired", "revoked"] as const;
export const invitationStatusEnum = z.enum(invitationStatusValues);
export type InvitationStatus = z.infer<typeof invitationStatusEnum>;

export interface UserInvitation {
  id: string;
  /** SHA-256 hex of the raw invite token. The raw token is NEVER stored. */
  tokenHash: string;
  role: UserRole;
  email: string | null;
  department: string | null;
  invitedByUserId: string | null;
  invitedByUsername: string | null;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
  acceptedByUserId: string | null;
  revokedAt: Date | null;
  /** Derived at read time from the timestamp columns — never persisted. */
  status: InvitationStatus;
}

export const insertUserInvitationSchema = z.object({
  tokenHash: z.string().length(64),
  role: userRoleEnum,
  email: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  invitedByUserId: z.string().nullable().optional(),
  invitedByUsername: z.string().nullable().optional(),
  expiresAt: z.date(),
});
export type InsertUserInvitation = z.infer<typeof insertUserInvitationSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Task #286 — per-user persisted tool state (planners / calculators / wizards).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Stable per-tool identifier, e.g. "deployment-pipeline-planner". Lowercase
 * kebab-case only — validated at the route layer so an arbitrary string can
 * never become a storage key.
 */
export const TOOL_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Serialized-JSON payload cap for one tool-state row (256 KB). These are
 * planner/calculator form snapshots — far below this in practice; the cap
 * bounds DB row growth and abuse.
 */
export const TOOL_STATE_MAX_BYTES = 256 * 1024;

export interface UserToolState {
  /** Session user id string ("anonymous" under the auth bypass). */
  userKey: string;
  toolKey: string;
  /** Raw JSON document string as persisted. */
  state: string;
  /** Monotonic optimistic-concurrency token. First persisted snapshot is 1. */
  revision: number;
  updatedAt: Date;
}

// ─────────────────────────────────────────────────────────────────────────────
// Task #77 — ABAC, departmental scoping & approval workflow.
// ─────────────────────────────────────────────────────────────────────────────

export const dataClassValues = ["deidentified", "limited_dataset", "phi"] as const;
export const dataClassEnum = z.enum(dataClassValues);
export type DataClass = z.infer<typeof dataClassEnum>;

export const approvalStateValues = [
  "draft",
  "submitted",
  "reviewed",
  "approved",
  "rejected",
] as const;
export const approvalStateEnum = z.enum(approvalStateValues);
export type ApprovalState = z.infer<typeof approvalStateEnum>;

export interface ConversionApproval {
  id: string;
  jobId: string;
  fromState: ApprovalState;
  toState: ApprovalState;
  actorUserId: string | null;
  actorUsername: string | null;
  reason: string | null;
  createdAt: Date;
}

export interface NotificationPreferences {
  id: string;
  userId: string | null;
  emailEnabled: string;
  emailAddress: string | null;
  notifyOnComplete: string;
  notifyOnFailed: string;
  notifyOnRiskAlert: string;
  notifyOnCertification: string;
  slackWebhook: string | null;
  slackEnabled: string;
  createdAt: Date;
  updatedAt: Date;
}

// Task #536 — same ownership rule as user preferences (Task #533): the
// owner is server-derived, never client-supplied. The `userId` key REJECTS
// any present value (including null) instead of letting Zod silently strip
// it. These prefs carry emailAddress/slackWebhook, so a client-supplied
// target would let one user redirect another user's notifications. The
// body-based route pins the row to the authenticated actor (admins write
// the shared "default" bucket); admins target a specific user through the
// URL-scoped route, and the storage layer receives the owner through a
// dedicated required parameter (`upsertNotificationPreferences`).
export const insertNotificationPreferencesSchema = z.object({
  userId: z
    .never({
      invalid_type_error:
        "userId is server-derived from the session and cannot be supplied by the client",
    })
    .optional(),
  emailEnabled: z.string().optional(),
  emailAddress: z.string().nullable().optional(),
  notifyOnComplete: z.string().optional(),
  notifyOnFailed: z.string().optional(),
  notifyOnRiskAlert: z.string().optional(),
  notifyOnCertification: z.string().optional(),
  slackWebhook: z.string().nullable().optional(),
  slackEnabled: z.string().optional(),
});
// `userId` is omitted from the insert TYPE entirely — the schema key exists
// only to reject client-supplied values, so no server code can read it.
export type InsertNotificationPreferences = Omit<
  z.infer<typeof insertNotificationPreferencesSchema>,
  "userId"
>;

// ─────────────────────────────────────────────────────────────────────────────
// Conversion pipeline
// ─────────────────────────────────────────────────────────────────────────────

// `scheduled_conversions` was REMOVED in Task #550 (migrations mssql/0059 +
// sqlite/0012): a dead surface with no client caller whose client-supplied
// `source_file_path` was poisoned evidence for the GET /objects/*
// entitlement and had to be special-cased out of `listObjectPathSubmitters`.
// Removing the surface makes the "server-derived paths only" rule hold by
// construction.

/**
 * Zero-touch conversion triage (server/services/conversionTriage.ts).
 * Derived read-only from a completed job's `conversionReport`; shared here so
 * the API response and the client render off one contract.
 */
export type TriageVerdict = "auto_ready" | "needs_review" | "not_ready";
export interface TriageSignals {
  expressionsFlagged: number;
  visualsPlaceholder: number;
  /**
   * Visual-driven measures registered as verbatim Qlik fallbacks (BLANK()
   * placeholders). A visual can be status "translated" (its layout mapped
   * cleanly) yet still be backed by an untranslated fallback measure — so
   * this is a distinct demotion signal from `visualsPlaceholder`, and any
   * non-zero value blocks auto_ready (else a broken measure ships unreviewed).
   */
  visualsFallbackMeasures: number;
  dataSourcesManual: number;
  /** Fields emitted as Text only because their source type is not understood. */
  sourceTypesUnknown: number;
  errors: number;
}
export interface TriageResult {
  verdict: TriageVerdict;
  reasons: string[];
  signals: TriageSignals;
}
export interface TriageSummary {
  total: number;
  completed: number;
  autoReady: number;
  needsReview: number;
  notReady: number;
  autoReadyPercent: number;
}

export interface ConversionJob {
  id: string;
  name: string;
  status: JobStatus;
  priority: Priority;
  progress: number;
  sourceFileName: string;
  sourceFileSize: number;
  sourceFileType: FileType;
  sourceFilePath: string;
  outputFileName: string | null;
  outputFilePath: string | null;
  recordCount: number | null;
  fieldCount: number | null;
  errorMessage: string | null;
  conversionReport: ConversionReport | null;
  department: string | null;
  submittedBy: string | null;
  tags: string[] | null;
  category: string | null;
  workerId: string | null;
  claimedAt: Date | null;
  attemptCount: number;
  /** Monotonically advances when an attempt is claimed or invalidated. */
  attemptGeneration: number;
  availableAt: Date | null;
  terminalReason: TerminalReason | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  /** Task #56 — opt-out for organization Power BI theme injection. Default true. */
  useTheme: boolean;
  /**
   * Sample-data provenance (Settings → Sample data). Written exclusively
   * by the server-side demo loader at creation; no API route accepts it
   * from client input (upload/PATCH construct their column sets
   * explicitly). The demo remove/status predicate keys on THIS column —
   * never on the user-editable `sample-data` tag or the client-suppliable
   * `submittedBy` form field.
   */
  isSampleData: boolean;
  /**
   * Task #73 — envelope encryption mirror columns. Sidecar
   * (`<objectId>.env.json`) is the source of truth; these are
   * mirrored from the sidecar at upload time so admin queries can
   * surface KEK provenance without traversing the storage volume.
   * NULL on legacy unencrypted blobs.
   */
  envelopeKekProvider: string | null;
  envelopeKekVersion: string | null;
  envelopeIv: string | null;
  envelopeAuthTag: string | null;
  envelopeWrappedDek: string | null;
  envelopePlainSizeBytes: number | null;
  /** Task #77 — ABAC data classification. Defaults to `phi`. */
  dataClass: DataClass;
  /** Task #77 — Power BI workspace this job will be promoted to (NULL until set). */
  workspaceTarget: string | null;
  /** Task #77 — current state in the four-stage approval workflow. */
  approvalState: ApprovalState;
  /**
   * Task #293 — PHI retention. Non-null once the worker retention sweep
   * has deleted every blob belonging to this job from object storage.
   * The job row itself (and its audit trail) is always retained.
   */
  blobsPurgedAt: Date | null;
}

export const insertConversionJobSchema = z.object({
  name: z.string(),
  status: jobStatusEnum.optional(),
  priority: priorityEnum.optional(),
  progress: z.number().optional(),
  sourceFileName: z.string(),
  sourceFileSize: z.number(),
  sourceFileType: fileTypeEnum,
  sourceFilePath: z.string(),
  outputFileName: z.string().nullable().optional(),
  outputFilePath: z.string().nullable().optional(),
  recordCount: z.number().nullable().optional(),
  fieldCount: z.number().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  conversionReport: z.unknown().nullable().optional(),
  department: z.string().nullable().optional(),
  submittedBy: z.string().nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
  category: z.string().nullable().optional(),
  workerId: z.string().nullable().optional(),
  claimedAt: z.coerce.date().nullable().optional(),
  attemptCount: z.number().optional(),
  attemptGeneration: z.number().optional(),
  availableAt: z.coerce.date().nullable().optional(),
  terminalReason: terminalReasonEnum.nullable().optional(),
  useTheme: z.boolean().optional(),
  // Server-internal (demo loader only) — no route forwards this from a body.
  isSampleData: z.boolean().optional(),
  dataClass: z.enum(["deidentified", "limited_dataset", "phi"]).optional(),
  workspaceTarget: z.string().nullable().optional(),
  approvalState: z.enum(["draft", "submitted", "reviewed", "approved", "rejected"]).optional(),
});
export type InsertConversionJob = z.infer<typeof insertConversionJobSchema>;

export interface AuditLog {
  id: string;
  jobId: string | null;
  action: AuditAction;
  details: unknown;
  /** Present only when persisted details could not be safely decoded. */
  detailsDiagnostic?: {
    rowId: string;
    provider: "sqlite" | "mssql";
    reason:
      | "malformed_json"
      | "oversized"
      | "max_depth"
      | "node_budget"
      | "unsupported_provider_shape";
  };
  ipAddress: string | null;
  userAgent: string | null;
  userId: string | null;
  username: string | null;
  prevHash: string | null;
  rowHash: string;
  createdAt: Date;
}

export const insertAuditLogSchema = z.object({
  jobId: z.string().nullable().optional(),
  action: auditActionEnum,
  details: z.unknown().nullable().optional(),
  ipAddress: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
});
export type InsertAuditLog = z.infer<typeof insertAuditLogSchema>;

export interface DataMapping {
  id: string;
  jobId: string;
  sourceField: string;
  sourceType: string;
  targetField: string;
  targetType: string;
  transformation: string | null;
  warning: string | null;
}

export const insertDataMappingSchema = z.object({
  jobId: z.string(),
  sourceField: z.string(),
  sourceType: z.string(),
  targetField: z.string(),
  targetType: z.string(),
  transformation: z.string().nullable().optional(),
  warning: z.string().nullable().optional(),
});
export type InsertDataMapping = z.infer<typeof insertDataMappingSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Data sources & dependencies
// ─────────────────────────────────────────────────────────────────────────────

export interface DataSource {
  id: string;
  name: string;
  type: DataSourceType;
  connectionString: string | null;
  host: string | null;
  port: number | null;
  database: string | null;
  schema: string | null;
  credentialStatus: CredentialStatus;
  description: string | null;
  owner: string | null;
  lastValidated: Date | null;
  isActive: number;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertDataSourceSchema = z.object({
  name: z.string(),
  type: dataSourceTypeEnum,
  connectionString: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  port: z.number().nullable().optional(),
  database: z.string().nullable().optional(),
  schema: z.string().nullable().optional(),
  credentialStatus: credentialStatusEnum.optional(),
  description: z.string().nullable().optional(),
  owner: z.string().nullable().optional(),
  lastValidated: z.coerce.date().nullable().optional(),
  isActive: z.number().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertDataSource = z.infer<typeof insertDataSourceSchema>;

export interface Dependency {
  id: string;
  jobId: string;
  dataSourceId: string;
  usageType: string | null;
  tableName: string | null;
  queryText: string | null;
  isRequired: number;
  createdAt: Date;
}

export const insertDependencySchema = z.object({
  jobId: z.string(),
  dataSourceId: z.string(),
  usageType: z.string().nullable().optional(),
  tableName: z.string().nullable().optional(),
  queryText: z.string().nullable().optional(),
  isRequired: z.number().optional(),
});
export type InsertDependency = z.infer<typeof insertDependencySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Expressions
// ─────────────────────────────────────────────────────────────────────────────

export interface Expression {
  id: string;
  jobId: string | null;
  name: string;
  qlikExpression: string;
  daxExpression: string | null;
  expressionType: ExpressionTypeEnum;
  translationStatus: TranslationStatus;
  complexity: string | null;
  notes: string | null;
  usageCount: number;
  isReusable: number;
  createdAt: Date;
  updatedAt: Date;
}

export const insertExpressionSchema = z.object({
  jobId: z.string().nullable().optional(),
  name: z.string(),
  qlikExpression: z.string(),
  daxExpression: z.string().nullable().optional(),
  expressionType: expressionTypeEnum,
  translationStatus: translationStatusEnum.optional(),
  complexity: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  usageCount: z.number().optional(),
  isReusable: z.number().optional(),
});
export type InsertExpression = z.infer<typeof insertExpressionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Migration phases
// ─────────────────────────────────────────────────────────────────────────────

export interface MigrationPhase {
  id: string;
  name: string;
  description: string | null;
  waveNumber: number;
  status: PhaseStatus;
  targetStartDate: Date | null;
  targetEndDate: Date | null;
  actualStartDate: Date | null;
  actualEndDate: Date | null;
  owner: string | null;
  stakeholders: string[] | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertMigrationPhaseSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  waveNumber: z.number(),
  status: phaseStatusEnum.optional(),
  targetStartDate: z.coerce.date().nullable().optional(),
  targetEndDate: z.coerce.date().nullable().optional(),
  actualStartDate: z.coerce.date().nullable().optional(),
  actualEndDate: z.coerce.date().nullable().optional(),
  owner: z.string().nullable().optional(),
  stakeholders: z.array(z.string()).nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertMigrationPhase = z.infer<typeof insertMigrationPhaseSchema>;

export interface PhaseAssignment {
  id: string;
  jobId: string;
  phaseId: string;
  assignedAt: Date;
  signoffStatus: SignoffStatus;
  signoffBy: string | null;
  signoffDate: Date | null;
  signoffNotes: string | null;
}

export const insertPhaseAssignmentSchema = z.object({
  jobId: z.string(),
  phaseId: z.string(),
  signoffStatus: signoffStatusEnum.optional(),
  signoffBy: z.string().nullable().optional(),
  signoffDate: z.coerce.date().nullable().optional(),
  signoffNotes: z.string().nullable().optional(),
});
export type InsertPhaseAssignment = z.infer<typeof insertPhaseAssignmentSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Integrations
// ─────────────────────────────────────────────────────────────────────────────

export interface IntegrationConnection {
  id: string;
  name: string;
  type: IntegrationType;
  status: ConnectionStatus;
  qlikTenantUrl: string | null;
  qlikApiKey: string | null;
  powerbiTenantId: string | null;
  powerbiClientId: string | null;
  powerbiClientSecret: string | null;
  powerbiDefaultWorkspaceId: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
  lastConnectedAt: Date | null;
  lastError: string | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertIntegrationConnectionSchema = z.object({
  name: z.string(),
  type: integrationTypeEnum,
  status: connectionStatusEnum.optional(),
  qlikTenantUrl: z.string().nullable().optional(),
  qlikApiKey: z.string().nullable().optional(),
  powerbiTenantId: z.string().nullable().optional(),
  powerbiClientId: z.string().nullable().optional(),
  powerbiClientSecret: z.string().nullable().optional(),
  powerbiDefaultWorkspaceId: z.string().nullable().optional(),
  accessToken: z.string().nullable().optional(),
  refreshToken: z.string().nullable().optional(),
  tokenExpiresAt: z.coerce.date().nullable().optional(),
  lastConnectedAt: z.coerce.date().nullable().optional(),
  lastError: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertIntegrationConnection = z.infer<typeof insertIntegrationConnectionSchema>;

export interface QlikApp {
  id: string;
  connectionId: string;
  qlikAppId: string;
  name: string;
  description: string | null;
  owner: string | null;
  lastReloadTime: Date | null;
  publishTime: Date | null;
  spaceId: string | null;
  spaceName: string | null;
  thumbnail: string | null;
  metadata: unknown;
  lastSyncedAt: Date;
}

export const insertQlikAppSchema = z.object({
  connectionId: z.string(),
  qlikAppId: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  owner: z.string().nullable().optional(),
  lastReloadTime: z.coerce.date().nullable().optional(),
  publishTime: z.coerce.date().nullable().optional(),
  spaceId: z.string().nullable().optional(),
  spaceName: z.string().nullable().optional(),
  thumbnail: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertQlikApp = z.infer<typeof insertQlikAppSchema>;

export interface PowerbiWorkspace {
  id: string;
  connectionId: string;
  workspaceId: string;
  name: string;
  type: string | null;
  isReadOnly: number | null;
  isOnDedicatedCapacity: number | null;
  metadata: unknown;
  lastSyncedAt: Date;
}

export const insertPowerbiWorkspaceSchema = z.object({
  connectionId: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  type: z.string().nullable().optional(),
  isReadOnly: z.number().nullable().optional(),
  isOnDedicatedCapacity: z.number().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertPowerbiWorkspace = z.infer<typeof insertPowerbiWorkspaceSchema>;

export interface Deployment {
  id: string;
  jobId: string;
  connectionId: string;
  workspaceId: string;
  workspaceName: string | null;
  status: DeploymentStatus;
  powerbiDatasetId: string | null;
  powerbiReportId: string | null;
  errorMessage: string | null;
  deployedAt: Date | null;
  deployedBy: string | null;
  createdAt: Date;
}

export const insertDeploymentSchema = z.object({
  jobId: z.string(),
  connectionId: z.string(),
  workspaceId: z.string(),
  workspaceName: z.string().nullable().optional(),
  status: deploymentStatusEnum.optional(),
  powerbiDatasetId: z.string().nullable().optional(),
  powerbiReportId: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  deployedAt: z.coerce.date().nullable().optional(),
  deployedBy: z.string().nullable().optional(),
});
export type InsertDeployment = z.infer<typeof insertDeploymentSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Validation engine
// ─────────────────────────────────────────────────────────────────────────────

export interface ValidationRule {
  id: string;
  jobId: string | null;
  name: string;
  description: string | null;
  validationType: ValidationType;
  sourceQuery: string | null;
  targetQuery: string | null;
  fieldName: string | null;
  aggregationFunction: string | null;
  expectedValue: string | null;
  tolerancePercent: number | null;
  isActive: number;
  priority: number;
  source: "auto" | "manual";
  createdAt: Date;
  updatedAt: Date;
}

export const validationRuleSourceEnum = z.enum(["auto", "manual"]);
export type ValidationRuleSource = z.infer<typeof validationRuleSourceEnum>;

export const insertValidationRuleSchema = z.object({
  jobId: z.string().nullable().optional(),
  name: z.string(),
  description: z.string().nullable().optional(),
  validationType: validationTypeEnum,
  sourceQuery: z.string().nullable().optional(),
  targetQuery: z.string().nullable().optional(),
  fieldName: z.string().nullable().optional(),
  aggregationFunction: z.string().nullable().optional(),
  expectedValue: z.string().nullable().optional(),
  tolerancePercent: z.number().nullable().optional(),
  isActive: z.number().optional(),
  priority: z.number().optional(),
  source: validationRuleSourceEnum.optional(),
});
export type InsertValidationRule = z.infer<typeof insertValidationRuleSchema>;

export interface ValidationResult {
  id: string;
  ruleId: string;
  jobId: string | null;
  status: ValidationStatus;
  sourceValue: string | null;
  targetValue: string | null;
  discrepancy: string | null;
  discrepancyPercent: number | null;
  executionTimeMs: number | null;
  errorMessage: string | null;
  runAt: Date;
}

export const insertValidationResultSchema = z.object({
  ruleId: z.string(),
  jobId: z.string().nullable().optional(),
  status: validationStatusEnum,
  sourceValue: z.string().nullable().optional(),
  targetValue: z.string().nullable().optional(),
  discrepancy: z.string().nullable().optional(),
  discrepancyPercent: z.number().nullable().optional(),
  executionTimeMs: z.number().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
});
export type InsertValidationResult = z.infer<typeof insertValidationResultSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Section Access → RLS
// ─────────────────────────────────────────────────────────────────────────────

export interface SectionAccessRule {
  id: string;
  jobId: string | null;
  accessType: SectionAccessType;
  accessField: string;
  accessValue: string | null;
  reductionFields: string[] | null;
  omitFields: string[] | null;
  originalScript: string | null;
  isActive: number;
  notes: string | null;
  createdAt: Date;
}

export const insertSectionAccessRuleSchema = z.object({
  jobId: z.string().nullable().optional(),
  accessType: sectionAccessTypeEnum,
  accessField: z.string(),
  accessValue: z.string().nullable().optional(),
  reductionFields: z.array(z.string()).nullable().optional(),
  omitFields: z.array(z.string()).nullable().optional(),
  originalScript: z.string().nullable().optional(),
  isActive: z.number().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertSectionAccessRule = z.infer<typeof insertSectionAccessRuleSchema>;

export interface RlsMapping {
  id: string;
  sectionAccessId: string | null;
  jobId: string | null;
  roleName: string;
  tableName: string;
  daxFilter: string;
  userMapping: unknown;
  conversionStatus: RlsConversionStatus;
  confidenceScore: number;
  warnings: string[] | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertRlsMappingSchema = z.object({
  sectionAccessId: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  roleName: z.string(),
  tableName: z.string(),
  daxFilter: z.string(),
  userMapping: z.unknown().nullable().optional(),
  conversionStatus: rlsConversionStatusEnum.optional(),
  confidenceScore: z.number().optional(),
  warnings: z.array(z.string()).nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertRlsMapping = z.infer<typeof insertRlsMappingSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Load script analyzer
// ─────────────────────────────────────────────────────────────────────────────

export interface LoadScript {
  id: string;
  jobId: string | null;
  name: string;
  scriptType: ScriptType;
  originalContent: string;
  parsedStructure: unknown;
  tableCount: number | null;
  variableCount: number | null;
  includeCount: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertLoadScriptSchema = z.object({
  jobId: z.string().nullable().optional(),
  name: z.string(),
  scriptType: scriptTypeEnum,
  originalContent: z.string(),
  parsedStructure: z.unknown().nullable().optional(),
  tableCount: z.number().nullable().optional(),
  variableCount: z.number().nullable().optional(),
  includeCount: z.number().nullable().optional(),
});
export type InsertLoadScript = z.infer<typeof insertLoadScriptSchema>;

export interface ScriptTransformation {
  id: string;
  scriptId: string;
  transformationType: TransformationType;
  tableName: string | null;
  originalCode: string;
  powerQueryM: string | null;
  dataflowJson: string | null;
  conversionStatus: TransformationConversionStatus;
  confidenceScore: number | null;
  lineNumber: number | null;
  dependencies: string[] | null;
  notes: string | null;
  createdAt: Date;
}

export const insertScriptTransformationSchema = z.object({
  scriptId: z.string(),
  transformationType: transformationTypeEnum,
  tableName: z.string().nullable().optional(),
  originalCode: z.string(),
  powerQueryM: z.string().nullable().optional(),
  dataflowJson: z.string().nullable().optional(),
  conversionStatus: transformationConversionStatusEnum.optional(),
  confidenceScore: z.number().nullable().optional(),
  lineNumber: z.number().nullable().optional(),
  dependencies: z.array(z.string()).nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertScriptTransformation = z.infer<typeof insertScriptTransformationSchema>;

export interface DataLineage {
  id: string;
  jobId: string | null;
  sourceTable: string;
  sourceField: string | null;
  sourceType: string | null;
  targetTable: string;
  targetField: string | null;
  targetType: string | null;
  transformationDescription: string | null;
  transformationId: string | null;
  lineageLevel: number;
  createdAt: Date;
}

export const insertDataLineageSchema = z.object({
  jobId: z.string().nullable().optional(),
  sourceTable: z.string(),
  sourceField: z.string().nullable().optional(),
  sourceType: z.string().nullable().optional(),
  targetTable: z.string(),
  targetField: z.string().nullable().optional(),
  targetType: z.string().nullable().optional(),
  transformationDescription: z.string().nullable().optional(),
  transformationId: z.string().nullable().optional(),
  lineageLevel: z.number().optional(),
});
export type InsertDataLineage = z.infer<typeof insertDataLineageSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Visual mappings & themes
// ─────────────────────────────────────────────────────────────────────────────

export interface VisualMapping {
  id: string;
  jobId: string | null;
  qlikObjectId: string | null;
  qlikChartType: QlikChartType;
  powerbiVisualType: PowerbiVisualType;
  title: string | null;
  dimensions: unknown;
  measures: unknown;
  sortOrder: unknown;
  conditionalFormatting: unknown;
  positionX: number | null;
  positionY: number | null;
  width: number | null;
  height: number | null;
  sheetName: string | null;
  conversionNotes: string | null;
  requiresCustomVisual: number | null;
  createdAt: Date;
}

export const insertVisualMappingSchema = z.object({
  jobId: z.string().nullable().optional(),
  qlikObjectId: z.string().nullable().optional(),
  qlikChartType: qlikChartTypeEnum,
  powerbiVisualType: powerbiVisualTypeEnum,
  title: z.string().nullable().optional(),
  dimensions: z.unknown().nullable().optional(),
  measures: z.unknown().nullable().optional(),
  sortOrder: z.unknown().nullable().optional(),
  conditionalFormatting: z.unknown().nullable().optional(),
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  sheetName: z.string().nullable().optional(),
  conversionNotes: z.string().nullable().optional(),
  requiresCustomVisual: z.number().nullable().optional(),
});
export type InsertVisualMapping = z.infer<typeof insertVisualMappingSchema>;

export interface ThemeDefinition {
  id: string;
  jobId: string | null;
  name: string;
  primaryColor: string | null;
  secondaryColors: string[] | null;
  fontFamily: string | null;
  fontSize: number | null;
  backgroundColor: string | null;
  foregroundColor: string | null;
  chartColors: string[] | null;
  powerbiThemeJson: string | null;
  createdAt: Date;
}

export const insertThemeDefinitionSchema = z.object({
  jobId: z.string().nullable().optional(),
  name: z.string(),
  primaryColor: z.string().nullable().optional(),
  secondaryColors: z.array(z.string()).nullable().optional(),
  fontFamily: z.string().nullable().optional(),
  fontSize: z.number().nullable().optional(),
  backgroundColor: z.string().nullable().optional(),
  foregroundColor: z.string().nullable().optional(),
  chartColors: z.array(z.string()).nullable().optional(),
  powerbiThemeJson: z.string().nullable().optional(),
});
export type InsertThemeDefinition = z.infer<typeof insertThemeDefinitionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Performance optimization advisor
// ─────────────────────────────────────────────────────────────────────────────

export interface ModelAnalysis {
  id: string;
  jobId: string | null;
  totalTables: number | null;
  totalRelationships: number | null;
  totalColumns: number | null;
  totalMeasures: number | null;
  estimatedRowCount: number | null;
  estimatedSizeMb: number | null;
  isStarSchema: number | null;
  hasCircularRelationships: number | null;
  hasInactiveRelationships: number | null;
  calculatedColumnsCount: number | null;
  complexMeasuresCount: number | null;
  modelStructure: unknown;
  analysisNotes: string | null;
  overallScore: number | null;
  analyzedAt: Date;
}

export const insertModelAnalysisSchema = z.object({
  jobId: z.string().nullable().optional(),
  totalTables: z.number().nullable().optional(),
  totalRelationships: z.number().nullable().optional(),
  totalColumns: z.number().nullable().optional(),
  totalMeasures: z.number().nullable().optional(),
  estimatedRowCount: z.number().nullable().optional(),
  estimatedSizeMb: z.number().nullable().optional(),
  isStarSchema: z.number().nullable().optional(),
  hasCircularRelationships: z.number().nullable().optional(),
  hasInactiveRelationships: z.number().nullable().optional(),
  calculatedColumnsCount: z.number().nullable().optional(),
  complexMeasuresCount: z.number().nullable().optional(),
  modelStructure: z.unknown().nullable().optional(),
  analysisNotes: z.string().nullable().optional(),
  overallScore: z.number().nullable().optional(),
});
export type InsertModelAnalysis = z.infer<typeof insertModelAnalysisSchema>;

export interface OptimizationRecommendation {
  id: string;
  analysisId: string;
  jobId: string | null;
  recommendationType: RecommendationType;
  priority: RecommendationPriority;
  title: string;
  description: string;
  impactDescription: string | null;
  estimatedImprovementPercent: number | null;
  tableName: string | null;
  columnName: string | null;
  suggestedAction: string | null;
  suggestedCode: string | null;
  isImplemented: number | null;
  implementedAt: Date | null;
  createdAt: Date;
}

export const insertOptimizationRecommendationSchema = z.object({
  analysisId: z.string(),
  jobId: z.string().nullable().optional(),
  recommendationType: recommendationTypeEnum,
  priority: recommendationPriorityEnum,
  title: z.string(),
  description: z.string(),
  impactDescription: z.string().nullable().optional(),
  estimatedImprovementPercent: z.number().nullable().optional(),
  tableName: z.string().nullable().optional(),
  columnName: z.string().nullable().optional(),
  suggestedAction: z.string().nullable().optional(),
  suggestedCode: z.string().nullable().optional(),
  isImplemented: z.number().nullable().optional(),
  implementedAt: z.coerce.date().nullable().optional(),
});
export type InsertOptimizationRecommendation = z.infer<typeof insertOptimizationRecommendationSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Regression testing
// ─────────────────────────────────────────────────────────────────────────────

export interface RegressionTest {
  id: string;
  jobId: string | null;
  name: string;
  description: string | null;
  testType: TestType;
  qlikQuery: string | null;
  powerbiQuery: string | null;
  expectedValue: string | null;
  tolerancePercent: number | null;
  kpiName: string | null;
  tableName: string | null;
  fieldName: string | null;
  isActive: number;
  lastRunAt: Date | null;
  lastStatus: ValidationStatus | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertRegressionTestSchema = z.object({
  jobId: z.string().nullable().optional(),
  name: z.string(),
  description: z.string().nullable().optional(),
  testType: testTypeEnum,
  qlikQuery: z.string().nullable().optional(),
  powerbiQuery: z.string().nullable().optional(),
  expectedValue: z.string().nullable().optional(),
  tolerancePercent: z.number().nullable().optional(),
  kpiName: z.string().nullable().optional(),
  tableName: z.string().nullable().optional(),
  fieldName: z.string().nullable().optional(),
  isActive: z.number().optional(),
  lastRunAt: z.coerce.date().nullable().optional(),
  lastStatus: validationStatusEnum.nullable().optional(),
});
export type InsertRegressionTest = z.infer<typeof insertRegressionTestSchema>;

export interface TestRun {
  id: string;
  testId: string;
  jobId: string | null;
  status: ValidationStatus;
  qlikValue: string | null;
  powerbiValue: string | null;
  discrepancy: string | null;
  discrepancyPercent: number | null;
  executionTimeMs: number | null;
  errorMessage: string | null;
  screenshotQlik: string | null;
  screenshotPowerbi: string | null;
  runAt: Date;
}

export const insertTestRunSchema = z.object({
  testId: z.string(),
  jobId: z.string().nullable().optional(),
  status: validationStatusEnum,
  qlikValue: z.string().nullable().optional(),
  powerbiValue: z.string().nullable().optional(),
  discrepancy: z.string().nullable().optional(),
  discrepancyPercent: z.number().nullable().optional(),
  executionTimeMs: z.number().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  screenshotQlik: z.string().nullable().optional(),
  screenshotPowerbi: z.string().nullable().optional(),
});
export type InsertTestRun = z.infer<typeof insertTestRunSchema>;

export interface TestSchedule {
  id: string;
  name: string;
  description: string | null;
  jobId: string | null;
  testIds: string[] | null;
  frequency: ScheduleFrequency;
  cronExpression: string | null;
  isActive: number;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  notifyOnFailure: number | null;
  notificationEmail: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertTestScheduleSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  testIds: z.array(z.string()).nullable().optional(),
  frequency: scheduleFrequencyEnum,
  cronExpression: z.string().nullable().optional(),
  isActive: z.number().optional(),
  lastRunAt: z.coerce.date().nullable().optional(),
  nextRunAt: z.coerce.date().nullable().optional(),
  notifyOnFailure: z.number().nullable().optional(),
  notificationEmail: z.string().nullable().optional(),
});
export type InsertTestSchedule = z.infer<typeof insertTestScheduleSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Executive features
// ─────────────────────────────────────────────────────────────────────────────

export interface MigrationMetrics {
  id: string;
  date: Date;
  totalDashboards: number;
  completedDashboards: number;
  inProgressDashboards: number;
  pendingDashboards: number;
  failedDashboards: number;
  byDepartment: unknown;
  byWave: unknown;
  byPriority: unknown;
  riskSummary: unknown;
  createdAt: Date;
}

export const insertMigrationMetricsSchema = z.object({
  date: z.coerce.date().optional(),
  totalDashboards: z.number().optional(),
  completedDashboards: z.number().optional(),
  inProgressDashboards: z.number().optional(),
  pendingDashboards: z.number().optional(),
  failedDashboards: z.number().optional(),
  byDepartment: z.unknown().nullable().optional(),
  byWave: z.unknown().nullable().optional(),
  byPriority: z.unknown().nullable().optional(),
  riskSummary: z.unknown().nullable().optional(),
});
export type InsertMigrationMetrics = z.infer<typeof insertMigrationMetricsSchema>;

export interface RoiTracking {
  id: string;
  jobId: string | null;
  type: RoiTrackingType;
  description: string | null;
  qlikCost: number | null;
  powerbiCost: number | null;
  estimatedHoursSaved: number | null;
  actualHoursSaved: number | null;
  conversionTimeMinutes: number | null;
  manualEffortMinutes: number | null;
  notes: string | null;
  recordedAt: Date;
}

export const insertRoiTrackingSchema = z.object({
  jobId: z.string().nullable().optional(),
  type: roiTrackingTypeEnum,
  description: z.string().nullable().optional(),
  qlikCost: z.number().nullable().optional(),
  powerbiCost: z.number().nullable().optional(),
  estimatedHoursSaved: z.number().nullable().optional(),
  actualHoursSaved: z.number().nullable().optional(),
  conversionTimeMinutes: z.number().nullable().optional(),
  manualEffortMinutes: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertRoiTracking = z.infer<typeof insertRoiTrackingSchema>;

export interface AdoptionAnalytics {
  id: string;
  jobId: string | null;
  dashboardName: string;
  department: string | null;
  qlikViewCount: number | null;
  powerbiViewCount: number | null;
  qlikLastAccessed: Date | null;
  powerbiLastAccessed: Date | null;
  uniqueUsers: number | null;
  adoptionRate: number | null;
  trainingCompleted: number | null;
  trainingNeeded: number | null;
  notes: string | null;
  updatedAt: Date;
}

export const insertAdoptionAnalyticsSchema = z.object({
  jobId: z.string().nullable().optional(),
  dashboardName: z.string(),
  department: z.string().nullable().optional(),
  qlikViewCount: z.number().nullable().optional(),
  powerbiViewCount: z.number().nullable().optional(),
  qlikLastAccessed: z.coerce.date().nullable().optional(),
  powerbiLastAccessed: z.coerce.date().nullable().optional(),
  uniqueUsers: z.number().nullable().optional(),
  adoptionRate: z.number().nullable().optional(),
  trainingCompleted: z.number().nullable().optional(),
  trainingNeeded: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertAdoptionAnalytics = z.infer<typeof insertAdoptionAnalyticsSchema>;

export interface ComplianceCertification {
  id: string;
  jobId: string | null;
  phaseId: string | null;
  certificationType: string;
  name: string;
  description: string | null;
  status: CertificationStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  expiresAt: Date | null;
  documentPath: string | null;
  auditFindings: unknown;
  complianceControls: unknown;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertComplianceCertificationSchema = z.object({
  jobId: z.string().nullable().optional(),
  phaseId: z.string().nullable().optional(),
  certificationType: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  status: certificationStatusEnum.optional(),
  reviewedBy: z.string().nullable().optional(),
  reviewedAt: z.coerce.date().nullable().optional(),
  approvedBy: z.string().nullable().optional(),
  approvedAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  documentPath: z.string().nullable().optional(),
  auditFindings: z.unknown().nullable().optional(),
  complianceControls: z.unknown().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertComplianceCertification = z.infer<typeof insertComplianceCertificationSchema>;

export interface RiskScore {
  id: string;
  jobId: string | null;
  overallScore: number;
  riskLevel: RiskLevel;
  complexityScore: number | null;
  dependencyScore: number | null;
  securityScore: number | null;
  dataVolumeScore: number | null;
  expressionScore: number | null;
  unconvertedExpressions: number | null;
  customVisuals: number | null;
  criticalDependencies: number | null;
  riskFactors: unknown;
  mitigationSteps: unknown;
  lastCalculatedAt: Date;
  createdAt: Date;
}

export const insertRiskScoreSchema = z.object({
  jobId: z.string().nullable().optional(),
  overallScore: z.number(),
  riskLevel: riskLevelEnum,
  complexityScore: z.number().nullable().optional(),
  dependencyScore: z.number().nullable().optional(),
  securityScore: z.number().nullable().optional(),
  dataVolumeScore: z.number().nullable().optional(),
  expressionScore: z.number().nullable().optional(),
  unconvertedExpressions: z.number().nullable().optional(),
  customVisuals: z.number().nullable().optional(),
  criticalDependencies: z.number().nullable().optional(),
  riskFactors: z.unknown().nullable().optional(),
  mitigationSteps: z.unknown().nullable().optional(),
});
export type InsertRiskScore = z.infer<typeof insertRiskScoreSchema>;

export interface Communication {
  id: string;
  type: CommunicationType;
  status: CommunicationStatus;
  title: string;
  content: string | null;
  department: string | null;
  phaseId: string | null;
  targetAudience: string[] | null;
  scheduledAt: Date | null;
  sentAt: Date | null;
  sentBy: string | null;
  recipients: unknown;
  checklistItems: unknown;
  trainingDetails: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertCommunicationSchema = z.object({
  type: communicationTypeEnum,
  status: communicationStatusEnum.optional(),
  title: z.string(),
  content: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  phaseId: z.string().nullable().optional(),
  targetAudience: z.array(z.string()).nullable().optional(),
  scheduledAt: z.coerce.date().nullable().optional(),
  sentAt: z.coerce.date().nullable().optional(),
  sentBy: z.string().nullable().optional(),
  recipients: z.unknown().nullable().optional(),
  checklistItems: z.unknown().nullable().optional(),
  trainingDetails: z.unknown().nullable().optional(),
});
export type InsertCommunication = z.infer<typeof insertCommunicationSchema>;

export interface ChecklistItem {
  id: string;
  communicationId: string | null;
  phaseId: string | null;
  department: string | null;
  title: string;
  description: string | null;
  isCompleted: number | null;
  completedBy: string | null;
  completedAt: Date | null;
  dueDate: Date | null;
  assignedTo: string | null;
  sortOrder: number | null;
  createdAt: Date;
}

export const insertChecklistItemSchema = z.object({
  communicationId: z.string().nullable().optional(),
  phaseId: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  title: z.string(),
  description: z.string().nullable().optional(),
  isCompleted: z.number().nullable().optional(),
  completedBy: z.string().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  assignedTo: z.string().nullable().optional(),
  sortOrder: z.number().nullable().optional(),
});
export type InsertChecklistItem = z.infer<typeof insertChecklistItemSchema>;

export interface TrainingSchedule {
  id: string;
  title: string;
  description: string | null;
  department: string | null;
  phaseId: string | null;
  instructor: string | null;
  location: string | null;
  isVirtual: number | null;
  meetingLink: string | null;
  scheduledAt: Date;
  durationMinutes: number | null;
  status: TrainingStatus;
  maxAttendees: number | null;
  registeredAttendees: number | null;
  attendees: unknown;
  materials: unknown;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertTrainingScheduleSchema = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  phaseId: z.string().nullable().optional(),
  instructor: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  isVirtual: z.number().nullable().optional(),
  meetingLink: z.string().nullable().optional(),
  scheduledAt: z.coerce.date(),
  durationMinutes: z.number().nullable().optional(),
  status: trainingStatusEnum.optional(),
  maxAttendees: z.number().nullable().optional(),
  registeredAttendees: z.number().nullable().optional(),
  attendees: z.unknown().nullable().optional(),
  materials: z.unknown().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertTrainingSchedule = z.infer<typeof insertTrainingScheduleSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Export history
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportHistory {
  id: string;
  jobId: string | null;
  exportType: ExportType;
  fileName: string;
  fileSize: number | null;
  filePath: string | null;
  downloadCount: number;
  exportedBy: string | null;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: Date;
  lastDownloadedAt: Date | null;
}

export const insertExportHistorySchema = z.object({
  jobId: z.string().nullable().optional(),
  exportType: exportTypeEnum,
  fileName: z.string(),
  fileSize: z.number().nullable().optional(),
  filePath: z.string().nullable().optional(),
  exportedBy: z.string().nullable().optional(),
  ipAddress: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
  lastDownloadedAt: z.coerce.date().nullable().optional(),
});
export type InsertExportHistory = z.infer<typeof insertExportHistorySchema>;

// Chat models for AI assistant
export * from "./models/chat";

// ─────────────────────────────────────────────────────────────────────────────
// Data lineage & source mapping
// ─────────────────────────────────────────────────────────────────────────────

export interface SourceSystem {
  id: string;
  name: string;
  category: SourceSystemCategory;
  vendor: string | null;
  systemType: string | null;
  connectionString: string | null;
  host: string | null;
  port: number | null;
  database: string | null;
  schema: string | null;
  authMethod: string | null;
  credentialOwner: string | null;
  credentialExpiry: Date | null;
  connectionMethod: ConnectionMethod;
  powerbiConnectorName: string | null;
  gatewayRequired: number;
  migrationReadiness: MigrationReadiness;
  readinessScore: number | null;
  readinessNotes: string | null;
  description: string | null;
  department: string | null;
  owner: string | null;
  contactEmail: string | null;
  documentationUrl: string | null;
  dashboardCount: number;
  lastAccessedAt: Date | null;
  isActive: number;
  createdAt: Date;
  updatedAt: Date;
}

export const insertSourceSystemSchema = z.object({
  name: z.string(),
  category: sourceSystemCategoryEnum,
  vendor: z.string().nullable().optional(),
  systemType: z.string().nullable().optional(),
  connectionString: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  port: z.number().nullable().optional(),
  database: z.string().nullable().optional(),
  schema: z.string().nullable().optional(),
  authMethod: z.string().nullable().optional(),
  credentialOwner: z.string().nullable().optional(),
  credentialExpiry: z.coerce.date().nullable().optional(),
  connectionMethod: connectionMethodEnum.optional(),
  powerbiConnectorName: z.string().nullable().optional(),
  gatewayRequired: z.number().optional(),
  migrationReadiness: migrationReadinessEnum.optional(),
  readinessScore: z.number().nullable().optional(),
  readinessNotes: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  owner: z.string().nullable().optional(),
  contactEmail: z.string().nullable().optional(),
  documentationUrl: z.string().nullable().optional(),
  dashboardCount: z.number().optional(),
  lastAccessedAt: z.coerce.date().nullable().optional(),
  isActive: z.number().optional(),
});
export type InsertSourceSystem = z.infer<typeof insertSourceSystemSchema>;

export interface DataLineageNode {
  id: string;
  nodeType: LineageNodeType;
  name: string;
  displayName: string | null;
  sourceSystemId: string | null;
  jobId: string | null;
  tableName: string | null;
  filePath: string | null;
  queryText: string | null;
  positionX: number | null;
  positionY: number | null;
  layer: number;
  recordCount: number | null;
  fieldCount: number | null;
  lastRefreshed: Date | null;
  refreshFrequency: string | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertDataLineageNodeSchema = z.object({
  nodeType: lineageNodeTypeEnum,
  name: z.string(),
  displayName: z.string().nullable().optional(),
  sourceSystemId: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  tableName: z.string().nullable().optional(),
  filePath: z.string().nullable().optional(),
  queryText: z.string().nullable().optional(),
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  layer: z.number().optional(),
  recordCount: z.number().nullable().optional(),
  fieldCount: z.number().nullable().optional(),
  lastRefreshed: z.coerce.date().nullable().optional(),
  refreshFrequency: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertDataLineageNode = z.infer<typeof insertDataLineageNodeSchema>;

export interface DataLineageEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  transformationType: string | null;
  transformationDetails: string | null;
  recordsTransferred: number | null;
  dataVolumeBytes: number | null;
  createdAt: Date;
}

export const insertDataLineageEdgeSchema = z.object({
  sourceNodeId: z.string(),
  targetNodeId: z.string(),
  transformationType: z.string().nullable().optional(),
  transformationDetails: z.string().nullable().optional(),
  recordsTransferred: z.number().nullable().optional(),
  dataVolumeBytes: z.number().nullable().optional(),
});
export type InsertDataLineageEdge = z.infer<typeof insertDataLineageEdgeSchema>;

export interface DashboardSourceMapping {
  id: string;
  jobId: string;
  sourceSystemId: string;
  tableName: string | null;
  queryText: string | null;
  usageType: string | null;
  isRequired: number;
  impactLevel: string | null;
  isUsed: number;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export const insertDashboardSourceMappingSchema = z.object({
  jobId: z.string(),
  sourceSystemId: z.string(),
  tableName: z.string().nullable().optional(),
  queryText: z.string().nullable().optional(),
  usageType: z.string().nullable().optional(),
  isRequired: z.number().optional(),
  impactLevel: z.string().nullable().optional(),
  isUsed: z.number().optional(),
  lastUsedAt: z.coerce.date().nullable().optional(),
});
export type InsertDashboardSourceMapping = z.infer<typeof insertDashboardSourceMappingSchema>;

export interface CredentialInventory {
  id: string;
  sourceSystemId: string;
  credentialType: string;
  accountName: string | null;
  qlikConfigured: number;
  powerbiConfigured: number;
  needsNewCredential: number;
  needsGateway: number;
  gatewayName: string | null;
  expiryDate: Date | null;
  rotationFrequency: string | null;
  lastRotated: Date | null;
  owner: string | null;
  ownerEmail: string | null;
  department: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertCredentialInventorySchema = z.object({
  sourceSystemId: z.string(),
  credentialType: z.string(),
  accountName: z.string().nullable().optional(),
  qlikConfigured: z.number().optional(),
  powerbiConfigured: z.number().optional(),
  needsNewCredential: z.number().optional(),
  needsGateway: z.number().optional(),
  gatewayName: z.string().nullable().optional(),
  expiryDate: z.coerce.date().nullable().optional(),
  rotationFrequency: z.string().nullable().optional(),
  lastRotated: z.coerce.date().nullable().optional(),
  owner: z.string().nullable().optional(),
  ownerEmail: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export type InsertCredentialInventory = z.infer<typeof insertCredentialInventorySchema>;

export interface SourceSystemImpact {
  id: string;
  sourceSystemId: string;
  affectedDashboards: number;
  affectedVisualizations: number;
  affectedUsers: number;
  downstreamQvds: string[] | null;
  downstreamDashboards: string[] | null;
  businessCriticality: string | null;
  estimatedDowntimeImpact: string | null;
  computedAt: Date;
}

export const insertSourceSystemImpactSchema = z.object({
  sourceSystemId: z.string(),
  affectedDashboards: z.number().optional(),
  affectedVisualizations: z.number().optional(),
  affectedUsers: z.number().optional(),
  downstreamQvds: z.array(z.string()).nullable().optional(),
  downstreamDashboards: z.array(z.string()).nullable().optional(),
  businessCriticality: z.string().nullable().optional(),
  estimatedDowntimeImpact: z.string().nullable().optional(),
});
export type InsertSourceSystemImpact = z.infer<typeof insertSourceSystemImpactSchema>;

export interface OrphanedData {
  id: string;
  nodeId: string | null;
  sourceSystemId: string | null;
  orphanType: string;
  name: string;
  filePath: string | null;
  loadedBy: string[] | null;
  consumedBy: string[] | null;
  recommendation: string | null;
  estimatedSavingsBytes: number | null;
  detectedAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  reviewNotes: string | null;
}

export const insertOrphanedDataSchema = z.object({
  nodeId: z.string().nullable().optional(),
  sourceSystemId: z.string().nullable().optional(),
  orphanType: z.string(),
  name: z.string(),
  filePath: z.string().nullable().optional(),
  loadedBy: z.array(z.string()).nullable().optional(),
  consumedBy: z.array(z.string()).nullable().optional(),
  recommendation: z.string().nullable().optional(),
  estimatedSavingsBytes: z.number().nullable().optional(),
  reviewedAt: z.coerce.date().nullable().optional(),
  reviewedBy: z.string().nullable().optional(),
  reviewNotes: z.string().nullable().optional(),
});
export type InsertOrphanedData = z.infer<typeof insertOrphanedDataSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// AI Chatbot persistence
// ─────────────────────────────────────────────────────────────────────────────

export interface ChatConversation {
  id: string;
  // Mandatory at write time since Task #534 (storage assertion + DB-level
  // guard; legacy NULL-owner rows were removed by migration under the chat
  // retention decision). Typed nullable only because the COLUMN stays
  // declared-nullable and read paths remain tolerant of a pre-cleanup
  // backup restore.
  userId: string | null;
  title: string | null;
  isActive: number;
  lastMessageAt: Date | null;
  messageCount: number;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

// Task #246 — chat ownership is server-derived, never client-supplied. The
// `userId` key deliberately REJECTS any present value (including null):
// Zod would otherwise silently strip an unknown key, which hides the
// attempt instead of failing it. Routes stamp the owner from the session,
// and the storage layer receives it through a dedicated required parameter
// (`createChatConversation`), not through this schema.
export const insertChatConversationSchema = z.object({
  userId: z
    .never({
      invalid_type_error:
        "userId is server-derived from the session and cannot be supplied by the client",
    })
    .optional(),
  title: z.string().nullable().optional(),
  isActive: z.number().optional(),
  lastMessageAt: z.coerce.date().nullable().optional(),
  messageCount: z.number().optional(),
  metadata: z.unknown().nullable().optional(),
});
// `userId` is omitted from the insert TYPE entirely — the schema key exists
// only to reject client-supplied values, so no server code can read it.
export type InsertChatConversation = Omit<
  z.infer<typeof insertChatConversationSchema>,
  "userId"
>;

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  suggestions: string[] | null;
  feedbackRating: number | null;
  feedbackNote: string | null;
  metadata: unknown;
  createdAt: Date;
}

export const insertChatMessageSchema = z.object({
  conversationId: z.string(),
  role: chatMessageRoleEnum,
  content: z.string(),
  suggestions: z.array(z.string()).nullable().optional(),
  feedbackRating: z.number().nullable().optional(),
  feedbackNote: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;

export interface UserPreferences {
  id: string;
  userId: string | null;
  chatbotVoiceEnabled: number;
  chatbotAutoSuggestions: number;
  chatbotProactiveAlerts: number;
  customTerminology: unknown;
  learnedPatterns: unknown;
  favoriteActions: string[] | null;
  recentPages: string[] | null;
  dashboardLayout: unknown;
  pinnedMetrics: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

// Task #533 — same ownership rule as chat conversations (Task #246): the
// owner is server-derived, never client-supplied. The `userId` key REJECTS
// any present value (including null) instead of letting Zod silently strip
// it. Routes pin the row to the authenticated actor, and the storage layer
// receives the owner through a dedicated required parameter
// (`upsertUserPreferences`), not through this schema.
export const insertUserPreferencesSchema = z.object({
  userId: z
    .never({
      invalid_type_error:
        "userId is server-derived from the session and cannot be supplied by the client",
    })
    .optional(),
  chatbotVoiceEnabled: z.number().optional(),
  chatbotAutoSuggestions: z.number().optional(),
  chatbotProactiveAlerts: z.number().optional(),
  customTerminology: z.unknown().nullable().optional(),
  learnedPatterns: z.unknown().nullable().optional(),
  favoriteActions: z.array(z.string()).nullable().optional(),
  recentPages: z.array(z.string()).nullable().optional(),
  dashboardLayout: z.unknown().nullable().optional(),
  pinnedMetrics: z.array(z.string()).nullable().optional(),
});
// `userId` is omitted from the insert TYPE entirely — the schema key exists
// only to reject client-supplied values, so no server code can read it.
export type InsertUserPreferences = Omit<
  z.infer<typeof insertUserPreferencesSchema>,
  "userId"
>;

export interface SmartAlert {
  id: string;
  alertType: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  title: string;
  message: string;
  actionUrl: string | null;
  actionLabel: string | null;
  jobId: string | null;
  phaseId: string | null;
  detectedAt: Date;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
  resolvedAt: Date | null;
  metadata: unknown;
}

export const insertSmartAlertSchema = z.object({
  alertType: alertTypeEnum,
  severity: alertSeverityEnum,
  status: alertStatusEnum.optional(),
  title: z.string(),
  message: z.string(),
  actionUrl: z.string().nullable().optional(),
  actionLabel: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  phaseId: z.string().nullable().optional(),
  acknowledgedAt: z.coerce.date().nullable().optional(),
  acknowledgedBy: z.string().nullable().optional(),
  resolvedAt: z.coerce.date().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertSmartAlert = z.infer<typeof insertSmartAlertSchema>;

export interface ChatWizard {
  id: string;
  conversationId: string | null;
  userId: string | null;
  wizardType: string;
  currentStep: number;
  totalSteps: number;
  status: WizardStatus;
  stepData: unknown;
  startedAt: Date;
  completedAt: Date | null;
}

// Task #533 — wizard ownership is server-derived, never client-supplied
// (same z.never() pattern as insertChatConversationSchema, Task #246).
// Routes stamp the owner from the session and the storage layer receives it
// through a dedicated required parameter (`createChatWizard`).
export const insertChatWizardSchema = z.object({
  conversationId: z.string().nullable().optional(),
  userId: z
    .never({
      invalid_type_error:
        "userId is server-derived from the session and cannot be supplied by the client",
    })
    .optional(),
  wizardType: z.string(),
  currentStep: z.number().optional(),
  totalSteps: z.number(),
  status: wizardStatusEnum.optional(),
  stepData: z.unknown().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
});
// `userId` is omitted from the insert TYPE entirely — the schema key exists
// only to reject client-supplied values, so no server code can read it.
export type InsertChatWizard = Omit<
  z.infer<typeof insertChatWizardSchema>,
  "userId"
>;

// Task #532 — `isPublic` is ENFORCED at the token endpoints: 0 (default)
// means the link resolves only for a signed-in session; 1 means anyone
// with the link can read until expiry/revocation. The legacy
// `allow_comments` DB column still exists (default 0) but was retired as
// dead weight — no comments feature ever existed — so it is no longer
// read, written, or accepted anywhere.
export interface SharedConversation {
  id: string;
  conversationId: string;
  shareToken: string;
  sharedBy: string | null;
  expiresAt: Date | null;
  accessCount: number;
  isPublic: number;
  createdAt: Date;
}

export const insertSharedConversationSchema = z.object({
  conversationId: z.string(),
  shareToken: z.string(),
  sharedBy: z.string().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  accessCount: z.number().optional(),
  isPublic: z.number().optional(),
});
export type InsertSharedConversation = z.infer<typeof insertSharedConversationSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Migration command center & enterprise features
// ─────────────────────────────────────────────────────────────────────────────

export interface MigrationProject {
  id: string;
  name: string;
  description: string | null;
  currentStage: MigrationStage;
  stageProgress: unknown;
  overallProgress: number;
  targetStartDate: Date | null;
  targetEndDate: Date | null;
  actualStartDate: Date | null;
  actualEndDate: Date | null;
  owner: string | null;
  teamMembers: string[] | null;
  stakeholders: string[] | null;
  totalApps: number;
  convertedApps: number;
  validatedApps: number;
  deployedApps: number;
  highRiskCount: number | null;
  blockerCount: number | null;
  settings: unknown;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertMigrationProjectSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  currentStage: migrationStageEnum.optional(),
  stageProgress: z.unknown().nullable().optional(),
  overallProgress: z.number().optional(),
  targetStartDate: z.coerce.date().nullable().optional(),
  targetEndDate: z.coerce.date().nullable().optional(),
  actualStartDate: z.coerce.date().nullable().optional(),
  actualEndDate: z.coerce.date().nullable().optional(),
  owner: z.string().nullable().optional(),
  teamMembers: z.array(z.string()).nullable().optional(),
  stakeholders: z.array(z.string()).nullable().optional(),
  totalApps: z.number().optional(),
  convertedApps: z.number().optional(),
  validatedApps: z.number().optional(),
  deployedApps: z.number().optional(),
  highRiskCount: z.number().nullable().optional(),
  blockerCount: z.number().nullable().optional(),
  settings: z.unknown().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertMigrationProject = z.infer<typeof insertMigrationProjectSchema>;

export interface ConversionResult {
  id: string;
  jobId: string | null;
  projectId: string | null;
  expressionName: string | null;
  originalExpression: string;
  convertedExpression: string | null;
  expressionType: string | null;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number | null;
  confidenceFactors: unknown;
  isValidated: number | null;
  validationResult: string | null;
  validationNotes: string | null;
  conversionSteps: unknown;
  patternsUsed: string[] | null;
  warnings: string[] | null;
  manualReviewRequired: number | null;
  manualReviewNotes: string | null;
  previousVersions: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export const insertConversionResultSchema = z.object({
  jobId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  expressionName: z.string().nullable().optional(),
  originalExpression: z.string(),
  convertedExpression: z.string().nullable().optional(),
  expressionType: z.string().nullable().optional(),
  confidenceLevel: confidenceLevelEnum.optional(),
  confidenceScore: z.number().nullable().optional(),
  confidenceFactors: z.unknown().nullable().optional(),
  isValidated: z.number().nullable().optional(),
  validationResult: z.string().nullable().optional(),
  validationNotes: z.string().nullable().optional(),
  conversionSteps: z.unknown().nullable().optional(),
  patternsUsed: z.array(z.string()).nullable().optional(),
  warnings: z.array(z.string()).nullable().optional(),
  manualReviewRequired: z.number().nullable().optional(),
  manualReviewNotes: z.string().nullable().optional(),
  previousVersions: z.unknown().nullable().optional(),
});
export type InsertConversionResult = z.infer<typeof insertConversionResultSchema>;

export interface AiRecommendation {
  id: string;
  projectId: string | null;
  jobId: string | null;
  userId: string | null;
  type: AiRecommendationType;
  priority: AiRecommendationPriority;
  title: string;
  description: string;
  actionUrl: string | null;
  actionLabel: string | null;
  toolName: string | null;
  context: unknown;
  relatedPatterns: string[] | null;
  isAccepted: number | null;
  acceptedAt: Date | null;
  isDismissed: number | null;
  dismissedAt: Date | null;
  feedbackRating: number | null;
  feedbackNotes: string | null;
  modelVersion: string | null;
  confidenceScore: number | null;
  createdAt: Date;
  expiresAt: Date | null;
}

export const insertAiRecommendationSchema = z.object({
  projectId: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  type: aiRecommendationTypeEnum,
  priority: aiRecommendationPriorityEnum.optional(),
  title: z.string(),
  description: z.string(),
  actionUrl: z.string().nullable().optional(),
  actionLabel: z.string().nullable().optional(),
  toolName: z.string().nullable().optional(),
  context: z.unknown().nullable().optional(),
  relatedPatterns: z.array(z.string()).nullable().optional(),
  isAccepted: z.number().nullable().optional(),
  acceptedAt: z.coerce.date().nullable().optional(),
  isDismissed: z.number().nullable().optional(),
  dismissedAt: z.coerce.date().nullable().optional(),
  feedbackRating: z.number().nullable().optional(),
  feedbackNotes: z.string().nullable().optional(),
  modelVersion: z.string().nullable().optional(),
  confidenceScore: z.number().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
});
export type InsertAiRecommendation = z.infer<typeof insertAiRecommendationSchema>;

export interface Comment {
  id: string;
  entityType: string;
  entityId: string;
  content: string;
  authorId: string | null;
  authorName: string | null;
  parentCommentId: string | null;
  mentions: string[] | null;
  isEdited: number | null;
  isResolved: number | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertCommentSchema = z.object({
  entityType: z.string(),
  entityId: z.string(),
  content: z.string(),
  authorId: z.string().nullable().optional(),
  authorName: z.string().nullable().optional(),
  parentCommentId: z.string().nullable().optional(),
  mentions: z.array(z.string()).nullable().optional(),
  isEdited: z.number().nullable().optional(),
  isResolved: z.number().nullable().optional(),
  resolvedBy: z.string().nullable().optional(),
  resolvedAt: z.coerce.date().nullable().optional(),
});
export type InsertComment = z.infer<typeof insertCommentSchema>;

export interface ActivityFeed {
  id: string;
  projectId: string | null;
  activityType: ActivityType;
  title: string;
  description: string | null;
  actorId: string | null;
  actorName: string | null;
  entityType: string | null;
  entityId: string | null;
  entityName: string | null;
  actionUrl: string | null;
  metadata: unknown;
  createdAt: Date;
}

export const insertActivityFeedSchema = z.object({
  projectId: z.string().nullable().optional(),
  activityType: activityTypeEnum,
  title: z.string(),
  description: z.string().nullable().optional(),
  actorId: z.string().nullable().optional(),
  actorName: z.string().nullable().optional(),
  entityType: z.string().nullable().optional(),
  entityId: z.string().nullable().optional(),
  entityName: z.string().nullable().optional(),
  actionUrl: z.string().nullable().optional(),
  metadata: z.unknown().nullable().optional(),
});
export type InsertActivityFeed = z.infer<typeof insertActivityFeedSchema>;

export interface ApprovalWorkflow {
  id: string;
  projectId: string | null;
  jobId: string | null;
  name: string;
  description: string | null;
  currentStage: ApprovalStage;
  status: ApprovalStatus;
  stages: unknown;
  requestedBy: string | null;
  requestedAt: Date;
  currentAssignee: string | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  resolutionNotes: string | null;
  dueDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertApprovalWorkflowSchema = z.object({
  projectId: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  name: z.string(),
  description: z.string().nullable().optional(),
  currentStage: approvalStageEnum.optional(),
  status: approvalStatusEnum.optional(),
  stages: z.unknown().nullable().optional(),
  requestedBy: z.string().nullable().optional(),
  requestedAt: z.coerce.date().optional(),
  currentAssignee: z.string().nullable().optional(),
  resolvedAt: z.coerce.date().nullable().optional(),
  resolvedBy: z.string().nullable().optional(),
  resolutionNotes: z.string().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
});
export type InsertApprovalWorkflow = z.infer<typeof insertApprovalWorkflowSchema>;

export interface TaskAssignment {
  id: string;
  projectId: string | null;
  jobId: string | null;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  assigneeId: string | null;
  assigneeName: string | null;
  assignedBy: string | null;
  dueDate: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  entityType: string | null;
  entityId: string | null;
  tags: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertTaskAssignmentSchema = z.object({
  projectId: z.string().nullable().optional(),
  jobId: z.string().nullable().optional(),
  title: z.string(),
  description: z.string().nullable().optional(),
  priority: taskPriorityEnum.optional(),
  status: taskStatusEnum.optional(),
  assigneeId: z.string().nullable().optional(),
  assigneeName: z.string().nullable().optional(),
  assignedBy: z.string().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  startedAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  entityType: z.string().nullable().optional(),
  entityId: z.string().nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
});
export type InsertTaskAssignment = z.infer<typeof insertTaskAssignmentSchema>;

export interface MigrationTemplate {
  id: string;
  name: string;
  description: string | null;
  category: TemplateCategory;
  stageChecklist: unknown;
  expressionPatterns: unknown;
  visualMappings: unknown;
  dataModelPatterns: unknown;
  estimatedDuration: string | null;
  complexityLevel: string | null;
  usageCount: number;
  rating: number | null;
  createdBy: string | null;
  isPublic: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertMigrationTemplateSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  category: templateCategoryEnum,
  stageChecklist: z.unknown().nullable().optional(),
  expressionPatterns: z.unknown().nullable().optional(),
  visualMappings: z.unknown().nullable().optional(),
  dataModelPatterns: z.unknown().nullable().optional(),
  estimatedDuration: z.string().nullable().optional(),
  complexityLevel: z.string().nullable().optional(),
  usageCount: z.number().optional(),
  rating: z.number().nullable().optional(),
  createdBy: z.string().nullable().optional(),
  isPublic: z.number().nullable().optional(),
});
export type InsertMigrationTemplate = z.infer<typeof insertMigrationTemplateSchema>;

export interface ExpressionPattern {
  id: string;
  name: string;
  category: string;
  subcategory: string | null;
  qlikPattern: string;
  daxPattern: string;
  description: string | null;
  qlikExample: string | null;
  daxExample: string | null;
  confidenceLevel: ConfidenceLevel;
  complexity: string | null;
  notes: string | null;
  caveats: string[] | null;
  usageCount: number;
  successRate: number | null;
  keywords: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

export const insertExpressionPatternSchema = z.object({
  name: z.string(),
  category: z.string(),
  subcategory: z.string().nullable().optional(),
  qlikPattern: z.string(),
  daxPattern: z.string(),
  description: z.string().nullable().optional(),
  qlikExample: z.string().nullable().optional(),
  daxExample: z.string().nullable().optional(),
  confidenceLevel: confidenceLevelEnum.optional(),
  complexity: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  caveats: z.array(z.string()).nullable().optional(),
  usageCount: z.number().optional(),
  successRate: z.number().nullable().optional(),
  keywords: z.array(z.string()).nullable().optional(),
});
export type InsertExpressionPattern = z.infer<typeof insertExpressionPatternSchema>;

export interface UserBehavior {
  id: string;
  userId: string | null;
  sessionId: string | null;
  actionType: string;
  actionTarget: string | null;
  actionData: unknown;
  projectId: string | null;
  migrationStage: string | null;
  duration: number | null;
  createdAt: Date;
}

export const insertUserBehaviorSchema = z.object({
  userId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  actionType: z.string(),
  actionTarget: z.string().nullable().optional(),
  actionData: z.unknown().nullable().optional(),
  projectId: z.string().nullable().optional(),
  migrationStage: z.string().nullable().optional(),
  duration: z.number().nullable().optional(),
});
export type InsertUserBehavior = z.infer<typeof insertUserBehaviorSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// SAML request cache & app settings
// ─────────────────────────────────────────────────────────────────────────────

export interface SamlRequestCacheRow {
  key: string;
  value: string;
  createdAt: Date;
}

export interface AppSetting {
  key: string;
  value: string;
  updatedAt: Date;
  updatedBy: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Watch-folder ingest + QVD source registry (on-prem automation)
// ─────────────────────────────────────────────────────────────────────────────

export const qvdUpstreamKindValues = [
  "sql_server",
  // Microsoft Fabric Warehouse — same TDS wire protocol as SQL Server
  // (bound via the workspace SQL endpoint, Entra ID auth at refresh time).
  // First-class kind so admins can label warehouse-backed mappings honestly
  // instead of masquerading them as on-prem SQL Server.
  "fabric_warehouse",
  "postgres",
  "mysql",
  "oracle",
  "odbc",
  "parquet",
  "csv",
  // Task #468 — REST/Web API upstream. A QVD produced by an API extract
  // binds to a live `Web.Contents` GET behind a URL parameter, the same
  // way database-fed QVDs bind to Sql.Database. GET-only; header NAMES may
  // be recorded for guidance but header VALUES are never stored on the row.
  "rest",
] as const;
export const qvdUpstreamKindEnum = z.enum(qvdUpstreamKindValues);
export type QvdUpstreamKind = z.infer<typeof qvdUpstreamKindEnum>;

export interface QvdUpstreamConfig {
  server?: string;
  database?: string;
  schema?: string;
  table?: string;
  query?: string;
  dsn?: string;
  filePath?: string;
  tnsName?: string;
  /**
   * Oracle service name (for Easy Connect `host:port/service`). When
   * `server` is set, the probe builds the connect string as
   * `host:port/serviceName`. Ignored for non-Oracle kinds. When
   * `tnsName` is set the probe uses that directly and `serviceName`
   * is unused. Either `serviceName` (with server) or `tnsName` must
   * be configured for Oracle drift probes to authenticate.
   */
  serviceName?: string;
  /** REST (Task #468): endpoint URL — http(s) only, becomes the emitted
   *  URL parameter's default value. */
  url?: string;
  /** REST: request method. Absent means GET; only GET is accepted —
   *  non-GET requests can't be safely re-issued on every refresh. */
  method?: string;
  /**
   * REST: custom request header NAMES only (e.g. "X-Api-Key") so the
   * emitted guidance can say exactly which headers to re-create in
   * Power BI. Header VALUES are never stored anywhere on the row —
   * entries containing ':' are rejected at the boundary so a pasted
   * "Name: value" pair can't smuggle a secret into the registry.
   */
  headerNames?: string[];
  /** REST missing-field semantics copied from the producing connection. */
  addMissingAsNull?: boolean;
}

export interface QvdRegistryEntry {
  id: string;
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  // Task #417 — optional composite-identity pins. A basename is not an
  // identity (finance/Sales.qvd ≠ marketing/Sales.qvd); pinning a mapping
  // to the folder it lives in and/or the exact file bytes lets lookups
  // match with precedence path+fingerprint → path → basename. NULL = not
  // pinned (legacy rows) — such mappings match by name only.
  sourceDirPath: string | null;
  contentSha256: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  // Task #37: latest drift-probe result, persisted by the nightly
  // scheduled job and the manual /validate endpoint. NULL until the
  // entry has been probed at least once.
  lastStatus: string | null;
  lastMessage: string | null;
  lastCheckedAt: Date | null;
  lastDurationMs: number | null;
  // Task #413: how much the last probe actually proved
  // (signed_in / file_accessible / reachability_only / none). NULL for
  // rows probed before the column existed — consumers must classify
  // NULL as unverified, never as signed-in.
  lastVerification: string | null;
}

export type InsertQvdRegistryEntry = {
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  sourceDirPath?: string | null;
  contentSha256?: string | null;
  notes?: string | null;
  createdBy?: string | null;
};

// Task #44: one row per probe, append-only, trimmed to the most recent
// N per registry_id. Surfaced in the admin Mappings tab as an
// expandable timeline so admins can distinguish a flaky share
// (intermittent unreachable) from a permanent breakage (renamed table)
// without grepping the audit log.
export interface QvdRegistryProbeHistoryEntry {
  id: string;
  registryId: string;
  status: string;
  message: string | null;
  durationMs: number;
  checkedAt: Date;
  // Task #413: verification level for this probe (NULL on legacy rows —
  // classify as unverified).
  verification: string | null;
}

export const watchIngestStatusValues = ["queued", "failed", "duplicate"] as const;
export const watchIngestStatusEnum = z.enum(watchIngestStatusValues);
export type WatchIngestStatus = z.infer<typeof watchIngestStatusEnum>;

export interface WatchFolderIngest {
  id: string;
  folderPath: string;
  filePath: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  jobId: string | null;
  status: WatchIngestStatus;
  errorMessage: string | null;
  host: string | null;
  ingestedAt: Date;
}

// ─── QVD registry auto-suggestions (Task #27) ───────────────────────────────

export const suggestionConfidenceValues = ["high", "medium", "low"] as const;
export const suggestionConfidenceEnum = z.enum(suggestionConfidenceValues);
export type SuggestionConfidence = z.infer<typeof suggestionConfidenceEnum>;

export const suggestionStatusValues = ["pending", "accepted", "dismissed"] as const;
export const suggestionStatusEnum = z.enum(suggestionStatusValues);
export type SuggestionStatus = z.infer<typeof suggestionStatusEnum>;

export interface QvdRegistrySuggestion {
  id: string;
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  /**
   * Task #417 — the STORE directory the miner saw the producer write into,
   * when the script said so. Accepting the suggestion carries this pin onto
   * the registry entry. NULL for bare STOREs and legacy suggestions.
   */
  sourceDirPath: string | null;
  sourceJobId: string | null;
  sourceLine: number | null;
  confidence: SuggestionConfidence;
  signature: string;
  status: SuggestionStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export type InsertQvdRegistrySuggestion = {
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  sourceDirPath?: string | null;
  sourceJobId?: string | null;
  sourceLine?: number | null;
  confidence: SuggestionConfidence;
  signature: string;
};

// ─── QVD registry rebind suggestions (Task #58) ────────────────────────

export interface QvdRegistryRebindSuggestion {
  id: string;
  registryId: string;
  candidateSchema: string | null;
  candidateTable: string;
  confidence: SuggestionConfidence;
  score: number;
  reason: string | null;
  signature: string;
  status: SuggestionStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export type InsertQvdRegistryRebindSuggestion = {
  registryId: string;
  candidateSchema?: string | null;
  candidateTable: string;
  confidence: SuggestionConfidence;
  score: number;
  reason?: string | null;
  signature: string;
};

// ─── AI DAX suggestions (Task #55) ──────────────────────────────────────

export const aiSuggestionStatusValues = ["proposed", "accepted", "rejected"] as const;
export const aiSuggestionStatusEnum = z.enum(aiSuggestionStatusValues);
export type AiSuggestionStatus = z.infer<typeof aiSuggestionStatusEnum>;

export const aiSuggestionConfidenceValues = ["high", "medium", "low"] as const;
export const aiSuggestionConfidenceEnum = z.enum(aiSuggestionConfidenceValues);
export type AiSuggestionConfidence = z.infer<typeof aiSuggestionConfidenceEnum>;

export interface AiDaxSuggestion {
  id: string;
  jobId: string;
  expressionName: string;
  qlikExpression: string;
  proposedDax: string;
  confidence: AiSuggestionConfidence;
  reasoning: string | null;
  contextSnapshot: Record<string, unknown> | null;
  status: AiSuggestionStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  model: string | null;
  createdAt: Date;
}

export type InsertAiDaxSuggestion = {
  jobId: string;
  expressionName: string;
  qlikExpression: string;
  proposedDax: string;
  confidence: AiSuggestionConfidence;
  reasoning?: string | null;
  contextSnapshot?: Record<string, unknown> | null;
  model?: string | null;
};

export type InsertWatchFolderIngest = {
  folderPath: string;
  filePath: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  jobId?: string | null;
  status?: WatchIngestStatus;
  errorMessage?: string | null;
  host?: string | null;
};
