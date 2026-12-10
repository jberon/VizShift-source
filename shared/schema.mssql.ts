// Kysely typed schema for the SQL Server target — THE production
// database contract.
//
// This is the `Database` interface that `server/db.mssql.ts` parameterizes
// `Kysely<Database>` with. It mirrors the DDL in
// `migrations/mssql/0001_initial.sql` row-for-row (66 tables fully typed —
// no `Record<string, unknown>` placeholders remain). It replaces the
// Drizzle-style `pgTable` declarations in `shared/schema.ts`, which was
// removed when the Postgres → SQL Server re-platform landed (2026-05-07,
// see `docs/changelog.md`).
//
// Type conventions:
//   * `Generated<T>` columns are populated by the DB (DEFAULT NEWID(),
//     SYSUTCDATETIME(), IDENTITY) — pass undefined on insert.
//   * UUID columns are `string` (Kysely returns them as hex strings).
//   * JSON columns are typed as `string` here; the storage layer
//     parses/stringifies via helpers in `server/storage/jsonHelpers.ts`
//     (to be added in step 3 of the port).
//   * Boolean-as-INT (0/1) columns stay `number` to match Drizzle's
//     existing semantics; Zod schemas can refine to booleans at the API
//     boundary.

import type { Generated, ColumnType } from "kysely";

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type TimestampTz = ColumnType<Date, Date | string | undefined, Date | string>;

export interface UsersTable {
  id: Generated<string>;
  username: string;
  password: string;
  role: "admin" | "analyst" | "viewer";
  email: string | null;
  department: string | null;
  /** Task #77 — JSON-serialized `string[] | null` (NULL = unrestricted). */
  department_allowlist: string | null;
  /** Task #77 — JSON-serialized `DataClass[] | null` (NULL = unrestricted). */
  data_class_allowlist: string | null;
  /**
   * Task #77 round-4 — durable admin override flag (migration 0024).
   * When `1`, `provisionUserFromOidc` SKIPS scope re-sync from SSO
   * claims so a manual admin edit survives the next sign-in. Cleared
   * (`0`) by an admin to re-enable SSO sync.
   */
  scope_overridden: Generated<boolean>;
  scope_override_set_at: Timestamp | null;
  scope_override_set_by: string | null;
  created_at: Generated<Timestamp>;
}

/**
 * Task #279 — admin-managed one-time invite links (migration 0040).
 * Only the SHA-256 hash of the invite token is stored; the raw token is
 * shown exactly once to the creating admin. Status (pending/accepted/
 * expired/revoked) is derived from the timestamp columns at read time.
 */
export interface UserInvitationsTable {
  id: Generated<string>;
  /** SHA-256 hex (64 chars) of the raw token — never the token itself. */
  token_hash: string;
  role: "admin" | "analyst" | "viewer";
  email: string | null;
  department: string | null;
  invited_by_user_id: string | null;
  invited_by_username: string | null;
  created_at: Generated<Timestamp>;
  expires_at: Timestamp;
  accepted_at: Timestamp | null;
  accepted_by_user_id: string | null;
  revoked_at: Timestamp | null;
}

/**
 * Task #286 — per-user persisted tool state (migration 0042).
 * One row per (user_key, tool_key); `state` is an opaque JSON document owned
 * by the client tool. `user_key` is a plain string (NOT a users FK) so the
 * synthetic "anonymous" id under the AUTH_DISABLED/PORTAL_ONLY bypass works
 * without a GUID cast and user deletion never cascades here.
 */
export interface UserToolStateTable {
  id: Generated<string>;
  user_key: string;
  tool_key: string;
  state: string;
  revision: Generated<number>;
  /**
   * Deliberately plain `Timestamp`, NOT `Generated<Timestamp>`: kysely 0.28's
   * `Generated<S>` does not unwrap a nested ColumnType, which silently turns
   * select/update types into the raw ColumnType object. `Timestamp`'s insert
   * side already permits `undefined`, so the DB default still applies.
   */
  updated_at: Timestamp;
}

export interface ConversionJobsTable {
  id: Generated<string>;
  name: string;
  status:
    | "pending"
    | "claimed"
    | "parsing"
    | "converting"
    | "generating"
    | "completed_unverified"
    | "completed"
    | "failed";
  priority: "critical" | "high" | "normal" | "low";
  progress: Generated<number>;
  source_file_name: string;
  source_file_size: number;
  source_file_type: "qvd" | "qvw" | "qvf";
  source_file_path: string;
  output_file_name: string | null;
  output_file_path: string | null;
  record_count: number | null;
  field_count: number | null;
  error_message: string | null;
  conversion_report: string | null;
  department: string | null;
  submitted_by: string | null;
  tags: string | null;
  category: string | null;
  worker_id: string | null;
  claimed_at: Timestamp | null;
  attempt_count: Generated<number>;
  attempt_generation: Generated<number>;
  available_at: Timestamp | null;
  terminal_reason: "error" | "crashed" | "exhausted" | "cancelled" | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
  completed_at: Timestamp | null;
  /**
   * Task #56 — when 1 (the default), the PBIX emitter injects the
   * configured organization Power BI theme into the generated archive.
   * Analysts can opt out per-job from the upload form.
   */
  use_theme: Generated<boolean>;
  /**
   * Sample-data provenance (migration 0047). Set only by the server-side
   * demo loader; the remove/status predicate keys on this bit because the
   * tag and submitted_by markers are both client-suppliable.
   */
  is_sample_data: Generated<boolean>;
  /**
   * Task #73 — application-layer envelope encryption. Mirror copies of
   * the sidecar `.env.json` next to the on-disk ciphertext (the sidecar
   * is the operational source of truth for decrypt; these columns are
   * for audit visibility + rotation reporting). All NULL when the blob
   * is in the legacy unencrypted layout (pre-Task #73 backfill).
   */
  envelope_kek_provider: string | null;
  envelope_kek_version: string | null;
  envelope_iv: string | null;
  envelope_auth_tag: string | null;
  envelope_wrapped_dek: string | null;
  envelope_plain_size_bytes: number | null;
  /**
   * Task #77 — ABAC data classification. NOT NULL DEFAULT 'phi' so the
   * column is fully populated for legacy rows after the migration.
   */
  data_class: Generated<"deidentified" | "limited_dataset" | "phi">;
  /** Task #77 — Power BI workspace this job will be promoted to. */
  workspace_target: string | null;
  /** Task #77 — current state in the four-stage approval workflow. */
  approval_state: Generated<"draft" | "submitted" | "reviewed" | "approved" | "rejected">;
  /**
   * Task #293 — PHI retention. Set (once) by the worker retention sweep
   * after every blob belonging to this job (source, output, envelope
   * sidecars, validated PBIX, visual-fidelity images) has been deleted
   * from object storage. NULL = blobs not purged. The sweep also nulls
   * output_file_path + envelope_*; source_file_path is retained (NOT
   * NULL non-PHI UUID path) — this column is the authoritative signal.
   */
  blobs_purged_at: Timestamp | null;
}

export type RetentionPurgeState =
  | "pending"
  | "running"
  | "succeeded"
  | "retryable_failed"
  | "terminal_failed";
export type RetentionReconciliationState =
  | "unchecked"
  | "confirmed_absent"
  | "drift_present"
  | "unknown";

export interface RetentionPurgeJobsTable {
  id: Generated<string>;
  conversion_job_id: string;
  job_name: string;
  eligible_at: Timestamp;
  state: Generated<RetentionPurgeState>;
  attempt_count: Generated<number>;
  lease_owner: string | null;
  lease_generation: Generated<number>;
  lease_expires_at: Timestamp | null;
  next_attempt_at: Timestamp | null;
  last_error: string | null;
  reconciliation_state: Generated<RetentionReconciliationState>;
  reconciled_at: Timestamp | null;
  created_at: Timestamp;
  updated_at: Timestamp;
  completed_at: Timestamp | null;
}

export interface RetentionPurgeObjectsTable {
  id: Generated<string>;
  purge_job_id: string;
  object_key: string;
  /** MSSQL persisted SHA-256 computed column; absent/null on SQLite. */
  object_key_hash: Generated<Uint8Array | null>;
  object_kind: string;
  state: Generated<RetentionPurgeState>;
  attempt_count: Generated<number>;
  lease_owner: string | null;
  lease_generation: Generated<number>;
  lease_expires_at: Timestamp | null;
  next_attempt_at: Timestamp | null;
  last_error: string | null;
  succeeded_at: Timestamp | null;
  last_attempt_at: Timestamp | null;
  reconciliation_state: Generated<RetentionReconciliationState>;
  reconciled_at: Timestamp | null;
  reconciliation_error: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
  completed_at: Timestamp | null;
}

export interface RetentionPurgeSweepsTable {
  id: Generated<string>;
  worker_id: string;
  started_at: Timestamp;
  completed_at: Timestamp | null;
  status: Generated<"running" | "succeeded" | "failed">;
  discovered_jobs: Generated<number>;
  claimed_jobs: Generated<number>;
  deleted_objects: Generated<number>;
  retryable_failures: Generated<number>;
  terminal_failures: Generated<number>;
  reconciliation_drift: Generated<number>;
  reconciliation_unknown: Generated<number>;
  last_error: string | null;
}

/**
 * Task #251 — mapper-drift guard for `toConversionJob` (server/storage/jobs.ts).
 *
 * That mapper hand-copies every ConversionJobsTable column into a camelCase
 * `ConversionJob`, reading `r.<col>` off an `any` row. If a column is added to
 * the table above but not to the mapper, the field silently vanishes from every
 * API response with NO type error. This canonical column list closes that gap
 * two ways:
 *
 *   • Forward drift (a listed name is not a real column) → the `satisfies`
 *     clause fails to compile.
 *   • Reverse drift (a real column is not listed) → `_MissingConversionJobColumn`
 *     resolves to that column's literal name instead of `never`, and the
 *     `_assertAllConversionJobColumnsListed` assignment below fails to compile.
 *
 * The runtime half (a Proxy that records which keys `toConversionJob` reads,
 * asserted ⊇ this list) lives in the storage tests and catches the case where a
 * column is listed here + typed on the table but never actually mapped.
 */
export const EXPECTED_CONVERSION_JOB_COLUMNS = [
  "id",
  "name",
  "status",
  "priority",
  "progress",
  "source_file_name",
  "source_file_size",
  "source_file_type",
  "source_file_path",
  "output_file_name",
  "output_file_path",
  "record_count",
  "field_count",
  "error_message",
  "conversion_report",
  "department",
  "submitted_by",
  "tags",
  "category",
  "worker_id",
  "claimed_at",
  "attempt_count",
  "attempt_generation",
  "available_at",
  "terminal_reason",
  "created_at",
  "updated_at",
  "completed_at",
  "use_theme",
  "is_sample_data",
  "envelope_kek_provider",
  "envelope_kek_version",
  "envelope_iv",
  "envelope_auth_tag",
  "envelope_wrapped_dek",
  "envelope_plain_size_bytes",
  "data_class",
  "workspace_target",
  "approval_state",
  "blobs_purged_at",
] as const satisfies readonly (keyof ConversionJobsTable)[];

/** Any table column NOT present in the list above (should stay `never`). */
type _MissingConversionJobColumn = Exclude<
  keyof ConversionJobsTable,
  (typeof EXPECTED_CONVERSION_JOB_COLUMNS)[number]
>;

/**
 * Compile-time reverse-drift assertion. If a new column is added to
 * ConversionJobsTable but not to EXPECTED_CONVERSION_JOB_COLUMNS, the RHS type
 * becomes a descriptive tuple and this `true` assignment stops compiling —
 * a loud reminder to (a) list the column here and (b) map it in toConversionJob.
 */
const _assertAllConversionJobColumnsListed: _MissingConversionJobColumn extends never
  ? true
  : ["Column missing from EXPECTED_CONVERSION_JOB_COLUMNS", _MissingConversionJobColumn] = true;
void _assertAllConversionJobColumnsListed;

/**
 * Task #77 — one row per approval-state transition. The most recent
 * row's `to_state` matches `conversion_jobs.approval_state`. Carries the
 * named approver and free-text reason so HIPAA accountability is intact
 * even after the user is deactivated.
 */
export interface ConversionApprovalsTable {
  id: Generated<string>;
  job_id: string;
  from_state: "draft" | "submitted" | "reviewed" | "approved" | "rejected";
  to_state: "draft" | "submitted" | "reviewed" | "approved" | "rejected";
  actor_user_id: string | null;
  actor_username: string | null;
  reason: string | null;
  created_at: Generated<Timestamp>;
}

export interface AuditLogsTable {
  id: Generated<string>;
  job_id: string | null;
  action:
    | "file_uploaded"
    | "conversion_started"
    | "conversion_progress"
    | "conversion_completed"
    | "conversion_completed_unverified"
    | "conversion_failed"
    | "file_downloaded"
    | "file_deleted"
    | "ai_credentials_updated"
    | "ai_credentials_cleared"
    | "data_sources_discovered"
    | "validation_suite_generated"
    | "validation_suite_regenerated"
    | "visuals_translated"
    | "admin_created"
    | "watcher_ingested"
    | "qvd_registry_changed"
    | "qvd_registry_validated"
    | "qvd_registry_drift_detected"
    | "ai_suggestion_proposed"
    | "ai_suggestion_accepted"
    | "ai_suggestion_rejected"
    | "branding_theme_updated"
    | "branding_theme_cleared"
    | "measure_naming_updated"
    | "measure_naming_cleared"
    | "ad_domain_updated"
    | "ad_domain_cleared"
    | "section_access_translated"
    | "conversion_requeued"
    | "conversion_requeue_evaluated"
    | "migration_forward_only_approved"
    | "blob_encrypted"
    | "blob_decrypt_failed"
    | "blob_backfill_encrypted"
    | "kek_rotation_started"
    | "kek_rotation_progress"
    | "kek_rotation_completed"
    | "kek_rotation_failed"
    | "secret_rotated"
    | "ai_outbound_blocked"
    | "conversion_submitted"
    | "conversion_reviewed"
    | "conversion_approved"
    | "conversion_rejected"
    | "abac_scope_denied"
    | "user_scope_updated"
    | "ai_outbound_redacted"
    | "ai_outbound_consented"
    | "phi_outbound_policy_changed"
    | "autopilot_advanced"
    | "autopilot_config_changed"
    | "lineage_emitted"
    | "lineage_dispatch_failed"
    | "user_invited"
    | "user_invite_accepted"
    | "user_invite_revoked"
    | "governance_record_created"
    | "governance_record_updated"
    | "governance_record_deleted"
    | "auth_settings_changed"
    | "retention_purged"
    | "demo_data_seeded"
    | "demo_data_removed";
  details: string | null;
  ip_address: string | null;
  user_agent: string | null;
  user_id: string | null;
  username: string | null;
  prev_hash: string | null;
  row_hash: Generated<string>;
  created_at: Generated<Timestamp>;
}

export interface SamlRequestCacheTable {
  key: string;
  value: string;
  created_at: Generated<TimestampTz>;
}

export interface AppSettingsTable {
  key: string;
  value: string;
  updated_at: Generated<TimestampTz>;
  updated_by: string | null;
}

/**
 * Task #469 — durable per-mapping Fabric data-movement state. One row per
 * qvd_source_registry mapping (FK CASCADE). `state` is the MovementItemState
 * JSON; NULL marks a create claim in progress (PK INSERT wins the claim
 * BEFORE any Fabric call). `version` is the optimistic-CAS token: every
 * write is UPDATE … WHERE version = <read>, so concurrent replicas retry
 * against fresh state instead of clobbering each other.
 */
export interface FabricMovementItemsTable {
  mapping_id: string;
  state: string | null;
  version: Generated<number>;
  /** Reads come back as Date (MSSQL DATETIME2) or ISO string (sqlite TEXT,
   * not in the generated conversion meta) — callers epoch-normalize. */
  claimed_at: ColumnType<Date | string | null, Date | null, Date | null>;
  updated_at: ColumnType<Date | string, Date, Date>;
  updated_by: string | null;
}

/**
 * PHI-aware movement gate — one acknowledgment row per registry mapping.
 * `signature` binds the acknowledgment to the exact PHI findings the
 * operator reviewed (sha256 over surfaces examined + per-surface class
 * counts); any change to the mapping's fields / producer script / source
 * metadata changes the signature and invalidates the acknowledgment.
 * `triggers` is the per-surface class-count JSON — counts only, never
 * matched text (the matched text would itself be PHI).
 */
export interface MovementPhiAcksTable {
  mapping_id: string;
  signature: string;
  acknowledged_by: string | null;
  acknowledged_by_user_id: string | null;
  acknowledged_at: ColumnType<Date | string, Date, Date>;
  triggers: string;
  note: string | null;
  updated_at: ColumnType<Date | string, Date, Date>;
}

export interface SessionsTable {
  sid: string;
  session: string;
  expires: Date;
}

export interface NotificationPreferencesTable {
  id: Generated<string>;
  user_id: string | null;
  email_enabled: Generated<string>;
  email_address: string | null;
  notify_on_complete: Generated<string>;
  notify_on_failed: Generated<string>;
  notify_on_risk_alert: Generated<string>;
  notify_on_certification: Generated<string>;
  slack_webhook: string | null;
  slack_enabled: Generated<string>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

// ScheduledConversionsTable was REMOVED in Task #550 (dropped by migrations
// mssql/0059 + sqlite/0012) — its client-supplied source_file_path was
// poisoned evidence for the object-download entitlement.

export interface DataMappingsTable {
  id: Generated<string>;
  job_id: string;
  source_field: string;
  source_type: string;
  target_field: string;
  target_type: string;
  transformation: string | null;
  warning: string | null;
}

export interface DataSourcesTable {
  id: Generated<string>;
  name: string;
  type:
    | "sql_server"
    | "oracle"
    | "postgresql"
    | "mysql"
    | "rest_api"
    | "odbc"
    | "qvd_file"
    | "excel"
    | "sharepoint"
    | "other";
  connection_string: string | null;
  host: string | null;
  port: number | null;
  database: string | null;
  schema: string | null;
  credential_status: Generated<"configured" | "pending" | "expired" | "not_required">;
  description: string | null;
  owner: string | null;
  last_validated: Timestamp | null;
  is_active: Generated<number>;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface DependenciesTable {
  id: Generated<string>;
  job_id: string;
  data_source_id: string;
  usage_type: string | null;
  table_name: string | null;
  query_text: string | null;
  is_required: Generated<number>;
  created_at: Generated<Timestamp>;
}

export interface ExpressionsTable {
  id: Generated<string>;
  job_id: string | null;
  name: string;
  qlik_expression: string;
  dax_expression: string | null;
  expression_type:
    | "set_analysis"
    | "aggregation"
    | "variable"
    | "script"
    | "calculated_field"
    | "master_item";
  translation_status: Generated<
    "translated" | "needs_review" | "manual_required" | "not_translatable"
  >;
  complexity: string | null;
  notes: string | null;
  usage_count: Generated<number>;
  is_reusable: Generated<number>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface MigrationPhasesTable {
  id: Generated<string>;
  name: string;
  description: string | null;
  wave_number: number;
  status: Generated<"planning" | "in_progress" | "validation" | "completed" | "on_hold">;
  target_start_date: Timestamp | null;
  target_end_date: Timestamp | null;
  actual_start_date: Timestamp | null;
  actual_end_date: Timestamp | null;
  owner: string | null;
  stakeholders: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface PhaseAssignmentsTable {
  id: Generated<string>;
  job_id: string;
  phase_id: string;
  assigned_at: Generated<Timestamp>;
  signoff_status: Generated<"pending" | "approved" | "rejected" | "conditional">;
  signoff_by: string | null;
  signoff_date: Timestamp | null;
  signoff_notes: string | null;
}

export interface IntegrationConnectionsTable {
  id: Generated<string>;
  name: string;
  type: "qlik_cloud" | "qlik_sense_enterprise" | "power_bi";
  status: Generated<"connected" | "disconnected" | "error" | "testing">;
  qlik_tenant_url: string | null;
  qlik_api_key: string | null;
  powerbi_tenant_id: string | null;
  powerbi_client_id: string | null;
  powerbi_client_secret: string | null;
  powerbi_default_workspace_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: Timestamp | null;
  last_connected_at: Timestamp | null;
  last_error: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface QlikAppsTable {
  id: Generated<string>;
  connection_id: string;
  qlik_app_id: string;
  name: string;
  description: string | null;
  owner: string | null;
  last_reload_time: Timestamp | null;
  publish_time: Timestamp | null;
  space_id: string | null;
  space_name: string | null;
  thumbnail: string | null;
  metadata: string | null;
  last_synced_at: Generated<Timestamp>;
}

export interface PowerbiWorkspacesTable {
  id: Generated<string>;
  connection_id: string;
  workspace_id: string;
  name: string;
  type: string | null;
  is_read_only: Generated<number | null>;
  is_on_dedicated_capacity: Generated<number | null>;
  metadata: string | null;
  last_synced_at: Generated<Timestamp>;
}

export interface DeploymentsTable {
  id: Generated<string>;
  job_id: string;
  connection_id: string;
  workspace_id: string;
  workspace_name: string | null;
  status: Generated<"pending" | "uploading" | "processing" | "completed" | "failed">;
  powerbi_dataset_id: string | null;
  powerbi_report_id: string | null;
  error_message: string | null;
  deployed_at: Timestamp | null;
  deployed_by: string | null;
  created_at: Generated<Timestamp>;
}

export interface ValidationRulesTable {
  id: Generated<string>;
  job_id: string | null;
  name: string;
  description: string | null;
  validation_type:
    | "row_count"
    | "aggregation"
    | "kpi"
    | "distinct_count"
    | "null_check"
    | "range_check"
    | "custom_query";
  source_query: string | null;
  target_query: string | null;
  field_name: string | null;
  aggregation_function: string | null;
  expected_value: string | null;
  tolerance_percent: Generated<number | null>;
  is_active: Generated<number>;
  priority: Generated<number>;
  source: Generated<"auto" | "manual">;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ValidationResultsTable {
  id: Generated<string>;
  rule_id: string;
  job_id: string | null;
  status: "pending" | "running" | "passed" | "failed" | "warning" | "error";
  source_value: string | null;
  target_value: string | null;
  discrepancy: string | null;
  discrepancy_percent: number | null;
  execution_time_ms: number | null;
  error_message: string | null;
  run_at: Generated<Timestamp>;
}

export interface SectionAccessRulesTable {
  id: Generated<string>;
  job_id: string | null;
  access_type: "user" | "group" | "ntname" | "userid" | "omit" | "reduction";
  access_field: string;
  access_value: string | null;
  reduction_fields: string | null;
  omit_fields: string | null;
  original_script: string | null;
  is_active: Generated<number>;
  notes: string | null;
  created_at: Generated<Timestamp>;
}

export interface RlsMappingsTable {
  id: Generated<string>;
  section_access_id: string | null;
  job_id: string | null;
  role_name: string;
  table_name: string;
  dax_filter: string;
  user_mapping: string | null;
  conversion_status: Generated<
    "converted" | "needs_review" | "manual_required" | "incompatible"
  >;
  confidence_score: Generated<number>;
  warnings: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface LoadScriptsTable {
  id: Generated<string>;
  job_id: string | null;
  name: string;
  script_type: "qvs" | "qvw_script" | "qvf_script" | "inline";
  original_content: string;
  parsed_structure: string | null;
  table_count: Generated<number | null>;
  variable_count: Generated<number | null>;
  include_count: Generated<number | null>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ScriptTransformationsTable {
  id: Generated<string>;
  script_id: string;
  transformation_type:
    | "load"
    | "join"
    | "concatenate"
    | "mapping"
    | "inline"
    | "resident"
    | "preceding"
    | "qualify"
    | "drop"
    | "rename"
    | "applymap"
    | "interval_match"
    | "generic"
    | "crosstable"
    | "hierarchy";
  table_name: string | null;
  original_code: string;
  power_query_m: string | null;
  dataflow_json: string | null;
  conversion_status: Generated<
    "converted" | "partial" | "manual_required" | "not_supported"
  >;
  confidence_score: Generated<number | null>;
  line_number: number | null;
  dependencies: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
}

export interface DataLineageTable {
  id: Generated<string>;
  job_id: string | null;
  source_table: string;
  source_field: string | null;
  source_type: string | null;
  target_table: string;
  target_field: string | null;
  target_type: string | null;
  transformation_description: string | null;
  transformation_id: string | null;
  lineage_level: Generated<number>;
  created_at: Generated<Timestamp>;
}

export interface VisualMappingsTable {
  id: Generated<string>;
  job_id: string | null;
  qlik_object_id: string | null;
  qlik_chart_type:
    | "bar_chart"
    | "line_chart"
    | "combo_chart"
    | "pie_chart"
    | "scatter_chart"
    | "treemap"
    | "pivot_table"
    | "straight_table"
    | "kpi"
    | "gauge"
    | "text_object"
    | "list_box"
    | "filter_pane"
    | "button"
    | "container"
    | "map"
    | "waterfall"
    | "boxplot"
    | "distribution_plot"
    | "histogram"
    | "mekko_chart"
    | "custom_extension";
  powerbi_visual_type:
    | "clusteredBarChart"
    | "clusteredColumnChart"
    | "stackedBarChart"
    | "stackedColumnChart"
    | "lineChart"
    | "areaChart"
    | "lineStackedColumnComboChart"
    | "pieChart"
    | "donutChart"
    | "scatterChart"
    | "treemap"
    | "matrix"
    | "table"
    | "card"
    | "multiRowCard"
    | "gauge"
    | "textbox"
    | "slicer"
    | "shape"
    | "azureMap"
    | "filledMap"
    | "arcgisMap"
    | "waterfallChart"
    | "boxWhisker"
    | "ribbon"
    | "funnel"
    | "decompositionTree"
    | "keyInfluencers"
    | "customVisual"
    | "actionButton"
    | "bookmarkNavigator";
  title: string | null;
  dimensions: string | null;
  measures: string | null;
  sort_order: string | null;
  conditional_formatting: string | null;
  position_x: number | null;
  position_y: number | null;
  width: number | null;
  height: number | null;
  sheet_name: string | null;
  conversion_notes: string | null;
  requires_custom_visual: Generated<number | null>;
  created_at: Generated<Timestamp>;
}

export interface ThemeDefinitionsTable {
  id: Generated<string>;
  job_id: string | null;
  name: string;
  primary_color: string | null;
  secondary_colors: string | null;
  font_family: string | null;
  font_size: number | null;
  background_color: string | null;
  foreground_color: string | null;
  chart_colors: string | null;
  powerbi_theme_json: string | null;
  created_at: Generated<Timestamp>;
}

export interface ModelAnalysisTable {
  id: Generated<string>;
  job_id: string | null;
  total_tables: Generated<number | null>;
  total_relationships: Generated<number | null>;
  total_columns: Generated<number | null>;
  total_measures: Generated<number | null>;
  estimated_row_count: number | null;
  estimated_size_mb: number | null;
  is_star_schema: Generated<number | null>;
  has_circular_relationships: Generated<number | null>;
  has_inactive_relationships: Generated<number | null>;
  calculated_columns_count: Generated<number | null>;
  complex_measures_count: Generated<number | null>;
  model_structure: string | null;
  analysis_notes: string | null;
  overall_score: number | null;
  analyzed_at: Generated<Timestamp>;
}

export interface OptimizationRecommendationsTable {
  id: Generated<string>;
  analysis_id: string;
  job_id: string | null;
  recommendation_type:
    | "star_schema"
    | "aggregation_table"
    | "column_removal"
    | "measure_optimization"
    | "relationship_fix"
    | "calculated_to_measure"
    | "data_type_change"
    | "index_suggestion"
    | "partition_suggestion"
    | "incremental_refresh"
    | "query_folding";
  priority: "critical" | "high" | "medium" | "low";
  title: string;
  description: string;
  impact_description: string | null;
  estimated_improvement_percent: number | null;
  table_name: string | null;
  column_name: string | null;
  suggested_action: string | null;
  suggested_code: string | null;
  is_implemented: Generated<number | null>;
  implemented_at: Timestamp | null;
  created_at: Generated<Timestamp>;
}

export interface RegressionTestsTable {
  id: Generated<string>;
  job_id: string | null;
  name: string;
  description: string | null;
  test_type:
    | "kpi_comparison"
    | "row_count"
    | "aggregation_match"
    | "visual_comparison"
    | "query_result"
    | "data_quality";
  qlik_query: string | null;
  powerbi_query: string | null;
  expected_value: string | null;
  tolerance_percent: Generated<number | null>;
  kpi_name: string | null;
  table_name: string | null;
  field_name: string | null;
  is_active: Generated<number>;
  last_run_at: Timestamp | null;
  last_status:
    | "pending"
    | "running"
    | "passed"
    | "failed"
    | "warning"
    | "error"
    | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface TestRunsTable {
  id: Generated<string>;
  test_id: string;
  job_id: string | null;
  status: "pending" | "running" | "passed" | "failed" | "warning" | "error";
  qlik_value: string | null;
  powerbi_value: string | null;
  discrepancy: string | null;
  discrepancy_percent: number | null;
  execution_time_ms: number | null;
  error_message: string | null;
  screenshot_qlik: string | null;
  screenshot_powerbi: string | null;
  run_at: Generated<Timestamp>;
}

export interface TestSchedulesTable {
  id: Generated<string>;
  name: string;
  description: string | null;
  job_id: string | null;
  test_ids: string | null;
  frequency: "once" | "hourly" | "daily" | "weekly" | "monthly";
  cron_expression: string | null;
  is_active: Generated<number>;
  last_run_at: Timestamp | null;
  next_run_at: Timestamp | null;
  notify_on_failure: Generated<number | null>;
  notification_email: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface MigrationMetricsTable {
  id: Generated<string>;
  date: Generated<Timestamp>;
  total_dashboards: Generated<number>;
  completed_dashboards: Generated<number>;
  in_progress_dashboards: Generated<number>;
  pending_dashboards: Generated<number>;
  failed_dashboards: Generated<number>;
  by_department: string | null;
  by_wave: string | null;
  by_priority: string | null;
  risk_summary: string | null;
  created_at: Generated<Timestamp>;
}

export interface RoiTrackingTable {
  id: Generated<string>;
  job_id: string | null;
  type: "hours_saved" | "license_cost" | "resource_utilization" | "custom";
  description: string | null;
  qlik_cost: number | null;
  powerbi_cost: number | null;
  estimated_hours_saved: number | null;
  actual_hours_saved: number | null;
  conversion_time_minutes: number | null;
  manual_effort_minutes: number | null;
  notes: string | null;
  recorded_at: Generated<Timestamp>;
}

export interface AdoptionAnalyticsTable {
  id: Generated<string>;
  job_id: string | null;
  dashboard_name: string;
  department: string | null;
  qlik_view_count: Generated<number | null>;
  powerbi_view_count: Generated<number | null>;
  qlik_last_accessed: Timestamp | null;
  powerbi_last_accessed: Timestamp | null;
  unique_users: Generated<number | null>;
  adoption_rate: Generated<number | null>;
  training_completed: Generated<number | null>;
  training_needed: Generated<number | null>;
  notes: string | null;
  updated_at: Generated<Timestamp>;
}

export interface ComplianceCertificationsTable {
  id: Generated<string>;
  job_id: string | null;
  phase_id: string | null;
  certification_type: string;
  name: string;
  description: string | null;
  status: Generated<"pending" | "in_review" | "approved" | "rejected" | "expired">;
  reviewed_by: string | null;
  reviewed_at: Timestamp | null;
  approved_by: string | null;
  approved_at: Timestamp | null;
  expires_at: Timestamp | null;
  document_path: string | null;
  audit_findings: string | null;
  hipaa_controls: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface RiskScoresTable {
  id: Generated<string>;
  job_id: string | null;
  overall_score: number;
  risk_level: "critical" | "high" | "medium" | "low" | "minimal";
  complexity_score: Generated<number | null>;
  dependency_score: Generated<number | null>;
  security_score: Generated<number | null>;
  data_volume_score: Generated<number | null>;
  expression_score: Generated<number | null>;
  unconverted_expressions: Generated<number | null>;
  custom_visuals: Generated<number | null>;
  critical_dependencies: Generated<number | null>;
  risk_factors: string | null;
  mitigation_steps: string | null;
  last_calculated_at: Generated<Timestamp>;
  created_at: Generated<Timestamp>;
}

export interface CommunicationsTable {
  id: Generated<string>;
  type:
    | "notification"
    | "announcement"
    | "go_live_checklist"
    | "training_schedule"
    | "status_update";
  status: Generated<"draft" | "scheduled" | "sent" | "completed" | "cancelled">;
  title: string;
  content: string | null;
  department: string | null;
  phase_id: string | null;
  target_audience: string | null;
  scheduled_at: Timestamp | null;
  sent_at: Timestamp | null;
  sent_by: string | null;
  recipients: string | null;
  checklist_items: string | null;
  training_details: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ChecklistItemsTable {
  id: Generated<string>;
  communication_id: string | null;
  phase_id: string | null;
  department: string | null;
  title: string;
  description: string | null;
  is_completed: Generated<number | null>;
  completed_by: string | null;
  completed_at: Timestamp | null;
  due_date: Timestamp | null;
  assigned_to: string | null;
  sort_order: Generated<number | null>;
  created_at: Generated<Timestamp>;
}

export interface TrainingSchedulesTable {
  id: Generated<string>;
  title: string;
  description: string | null;
  department: string | null;
  phase_id: string | null;
  instructor: string | null;
  location: string | null;
  is_virtual: Generated<number | null>;
  meeting_link: string | null;
  scheduled_at: Timestamp;
  duration_minutes: Generated<number | null>;
  status: Generated<"scheduled" | "in_progress" | "completed" | "cancelled">;
  max_attendees: number | null;
  registered_attendees: Generated<number | null>;
  attendees: string | null;
  materials: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ExportHistoryTable {
  id: Generated<string>;
  job_id: string | null;
  export_type:
    | "pbix"
    | "pdf"
    | "excel"
    | "html_slides"
    | "readme"
    | "bulk_download";
  file_name: string;
  file_size: number | null;
  file_path: string | null;
  download_count: Generated<number>;
  exported_by: string | null;
  ip_address: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  last_downloaded_at: Timestamp | null;
}

export interface SourceSystemsTable {
  id: Generated<string>;
  name: string;
  category: "database" | "cloud_app" | "file_source" | "external_provider";
  vendor: string | null;
  system_type: string | null;
  connection_string: string | null;
  host: string | null;
  port: number | null;
  database: string | null;
  schema: string | null;
  auth_method: string | null;
  credential_owner: string | null;
  credential_expiry: Timestamp | null;
  connection_method: Generated<
    | "native_connector"
    | "gateway_required"
    | "custom_api"
    | "file_import"
    | "dataflow"
    | "not_supported"
    | "unknown"
  >;
  powerbi_connector_name: string | null;
  gateway_required: Generated<number>;
  migration_readiness: Generated<
    "ready" | "needs_gateway" | "needs_development" | "not_compatible" | "unknown"
  >;
  readiness_score: number | null;
  readiness_notes: string | null;
  description: string | null;
  department: string | null;
  owner: string | null;
  contact_email: string | null;
  documentation_url: string | null;
  dashboard_count: Generated<number>;
  last_accessed_at: Timestamp | null;
  is_active: Generated<number>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface DataLineageNodesTable {
  id: Generated<string>;
  node_type:
    | "source_system"
    | "source_table"
    | "qvd_file"
    | "intermediate_table"
    | "dashboard"
    | "visualization"
    | "power_bi_dataset"
    | "power_bi_report";
  name: string;
  display_name: string | null;
  source_system_id: string | null;
  job_id: string | null;
  table_name: string | null;
  file_path: string | null;
  query_text: string | null;
  position_x: number | null;
  position_y: number | null;
  layer: Generated<number>;
  record_count: number | null;
  field_count: number | null;
  last_refreshed: Timestamp | null;
  refresh_frequency: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface DataLineageEdgesTable {
  id: Generated<string>;
  source_node_id: string;
  target_node_id: string;
  transformation_type: string | null;
  transformation_details: string | null;
  records_transferred: number | null;
  data_volume_bytes: number | null;
  created_at: Generated<Timestamp>;
}

export interface DashboardSourceMappingsTable {
  id: Generated<string>;
  job_id: string;
  source_system_id: string;
  table_name: string | null;
  query_text: string | null;
  usage_type: string | null;
  is_required: Generated<number>;
  impact_level: string | null;
  is_used: Generated<number>;
  last_used_at: Timestamp | null;
  created_at: Generated<Timestamp>;
}

export interface CredentialInventoryTable {
  id: Generated<string>;
  source_system_id: string;
  credential_type: string;
  account_name: string | null;
  qlik_configured: Generated<number>;
  powerbi_configured: Generated<number>;
  needs_new_credential: Generated<number>;
  needs_gateway: Generated<number>;
  gateway_name: string | null;
  expiry_date: Timestamp | null;
  rotation_frequency: string | null;
  last_rotated: Timestamp | null;
  owner: string | null;
  owner_email: string | null;
  department: string | null;
  notes: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface SourceSystemImpactTable {
  id: Generated<string>;
  source_system_id: string;
  affected_dashboards: Generated<number>;
  affected_visualizations: Generated<number>;
  affected_users: Generated<number>;
  downstream_qvds: string | null;
  downstream_dashboards: string | null;
  business_criticality: string | null;
  estimated_downtime_impact: string | null;
  computed_at: Generated<Timestamp>;
}

export interface OrphanedDataTable {
  id: Generated<string>;
  node_id: string | null;
  source_system_id: string | null;
  orphan_type: string;
  name: string;
  file_path: string | null;
  loaded_by: string | null;
  consumed_by: string | null;
  recommendation: string | null;
  estimated_savings_bytes: number | null;
  detected_at: Generated<Timestamp>;
  reviewed_at: Timestamp | null;
  reviewed_by: string | null;
  review_notes: string | null;
}

export interface ChatConversationsTable {
  id: Generated<string>;
  user_id: string | null;
  title: string | null;
  is_active: Generated<number>;
  last_message_at: Timestamp | null;
  message_count: Generated<number>;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ChatMessagesTable {
  id: Generated<string>;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  suggestions: string | null;
  feedback_rating: number | null;
  feedback_note: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
}

export interface UserPreferencesTable {
  id: Generated<string>;
  user_id: string | null;
  chatbot_voice_enabled: Generated<number>;
  chatbot_auto_suggestions: Generated<number>;
  chatbot_proactive_alerts: Generated<number>;
  custom_terminology: string | null;
  learned_patterns: string | null;
  favorite_actions: string | null;
  recent_pages: string | null;
  dashboard_layout: string | null;
  pinned_metrics: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface SmartAlertsTable {
  id: Generated<string>;
  alert_type:
    | "stalled_job"
    | "failed_job"
    | "approaching_deadline"
    | "high_complexity"
    | "data_quality_issue"
    | "performance_degradation"
    | "capacity_warning"
    | "compliance_risk";
  severity: "info" | "warning" | "critical";
  status: Generated<"active" | "acknowledged" | "resolved" | "dismissed">;
  title: string;
  message: string;
  action_url: string | null;
  action_label: string | null;
  job_id: string | null;
  phase_id: string | null;
  detected_at: Generated<Timestamp>;
  acknowledged_at: Timestamp | null;
  acknowledged_by: string | null;
  resolved_at: Timestamp | null;
  metadata: string | null;
}

export interface ChatWizardsTable {
  id: Generated<string>;
  conversation_id: string | null;
  user_id: string | null;
  wizard_type: string;
  current_step: Generated<number>;
  total_steps: number;
  status: Generated<"in_progress" | "completed" | "abandoned">;
  step_data: string | null;
  started_at: Generated<Timestamp>;
  completed_at: Timestamp | null;
}

export interface SharedConversationsTable {
  id: Generated<string>;
  conversation_id: string;
  share_token: string;
  shared_by: string | null;
  expires_at: Timestamp | null;
  access_count: Generated<number>;
  allow_comments: Generated<number>;
  is_public: Generated<number>;
  created_at: Generated<Timestamp>;
}

export interface MigrationProjectsTable {
  id: Generated<string>;
  name: string;
  description: string | null;
  current_stage: Generated<
    | "discovery"
    | "assessment"
    | "planning"
    | "conversion"
    | "validation"
    | "deployment"
    | "adoption"
    | "completed"
  >;
  stage_progress: string | null;
  overall_progress: Generated<number>;
  target_start_date: Timestamp | null;
  target_end_date: Timestamp | null;
  actual_start_date: Timestamp | null;
  actual_end_date: Timestamp | null;
  owner: string | null;
  team_members: string | null;
  stakeholders: string | null;
  total_apps: Generated<number>;
  converted_apps: Generated<number>;
  validated_apps: Generated<number>;
  deployed_apps: Generated<number>;
  high_risk_count: Generated<number | null>;
  blocker_count: Generated<number | null>;
  settings: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ConversionResultsTable {
  id: Generated<string>;
  job_id: string | null;
  project_id: string | null;
  expression_name: string | null;
  original_expression: string;
  converted_expression: string | null;
  expression_type: string | null;
  confidence_level: Generated<"high" | "medium" | "low" | "manual">;
  confidence_score: number | null;
  confidence_factors: string | null;
  is_validated: Generated<number | null>;
  validation_result: string | null;
  validation_notes: string | null;
  conversion_steps: string | null;
  patterns_used: string | null;
  warnings: string | null;
  manual_review_required: Generated<number | null>;
  manual_review_notes: string | null;
  previous_versions: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface AiRecommendationsTable {
  id: Generated<string>;
  project_id: string | null;
  job_id: string | null;
  user_id: string | null;
  type:
    | "next_step"
    | "tool_suggestion"
    | "optimization"
    | "risk_mitigation"
    | "best_practice"
    | "pattern_match";
  priority: Generated<"high" | "medium" | "low">;
  title: string;
  description: string;
  action_url: string | null;
  action_label: string | null;
  tool_name: string | null;
  context: string | null;
  related_patterns: string | null;
  is_accepted: number | null;
  accepted_at: Timestamp | null;
  is_dismissed: Generated<number | null>;
  dismissed_at: Timestamp | null;
  feedback_rating: number | null;
  feedback_notes: string | null;
  model_version: string | null;
  confidence_score: number | null;
  created_at: Generated<Timestamp>;
  expires_at: Timestamp | null;
}

export interface CommentsTable {
  id: Generated<string>;
  entity_type: string;
  entity_id: string;
  content: string;
  author_id: string | null;
  author_name: string | null;
  parent_comment_id: string | null;
  mentions: string | null;
  is_edited: Generated<number | null>;
  is_resolved: Generated<number | null>;
  resolved_by: string | null;
  resolved_at: Timestamp | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ActivityFeedTable {
  id: Generated<string>;
  project_id: string | null;
  activity_type:
    | "job_created"
    | "job_completed"
    | "job_failed"
    | "expression_converted"
    | "validation_passed"
    | "validation_failed"
    | "comment_added"
    | "approval_requested"
    | "approval_granted"
    | "approval_rejected"
    | "deployment_started"
    | "deployment_completed"
    | "stage_changed"
    | "team_member_added"
    | "document_exported";
  title: string;
  description: string | null;
  actor_id: string | null;
  actor_name: string | null;
  entity_type: string | null;
  entity_id: string | null;
  entity_name: string | null;
  action_url: string | null;
  metadata: string | null;
  created_at: Generated<Timestamp>;
}

export interface ApprovalWorkflowsTable {
  id: Generated<string>;
  project_id: string | null;
  job_id: string | null;
  name: string;
  description: string | null;
  current_stage: Generated<
    "technical_review" | "business_validation" | "security_review" | "final_approval"
  >;
  status: Generated<
    "pending" | "in_review" | "approved" | "rejected" | "changes_requested"
  >;
  stages: string | null;
  requested_by: string | null;
  requested_at: Generated<Timestamp>;
  current_assignee: string | null;
  resolved_at: Timestamp | null;
  resolved_by: string | null;
  resolution_notes: string | null;
  due_date: Timestamp | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface TaskAssignmentsTable {
  id: Generated<string>;
  project_id: string | null;
  job_id: string | null;
  title: string;
  description: string | null;
  priority: Generated<"urgent" | "high" | "medium" | "low">;
  status: Generated<"todo" | "in_progress" | "blocked" | "completed" | "cancelled">;
  assignee_id: string | null;
  assignee_name: string | null;
  assigned_by: string | null;
  due_date: Timestamp | null;
  started_at: Timestamp | null;
  completed_at: Timestamp | null;
  entity_type: string | null;
  entity_id: string | null;
  tags: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface MigrationTemplatesTable {
  id: Generated<string>;
  name: string;
  description: string | null;
  category:
    | "sales_dashboard"
    | "financial_reporting"
    | "healthcare_analytics"
    | "supply_chain"
    | "hr_analytics"
    | "marketing"
    | "operations"
    | "executive"
    | "custom";
  stage_checklist: string | null;
  expression_patterns: string | null;
  visual_mappings: string | null;
  data_model_patterns: string | null;
  estimated_duration: string | null;
  complexity_level: string | null;
  usage_count: Generated<number>;
  rating: number | null;
  created_by: string | null;
  is_public: Generated<number | null>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface ExpressionPatternsTable {
  id: Generated<string>;
  name: string;
  category: string;
  subcategory: string | null;
  qlik_pattern: string;
  dax_pattern: string;
  description: string | null;
  qlik_example: string | null;
  dax_example: string | null;
  confidence_level: Generated<"high" | "medium" | "low" | "manual">;
  complexity: string | null;
  notes: string | null;
  caveats: string | null;
  usage_count: Generated<number>;
  success_rate: number | null;
  keywords: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface UserBehaviorTable {
  id: Generated<string>;
  user_id: string | null;
  session_id: string | null;
  action_type: string;
  action_target: string | null;
  action_data: string | null;
  project_id: string | null;
  migration_stage: string | null;
  duration: number | null;
  created_at: Generated<Timestamp>;
}

export interface ConversationsTable {
  id: Generated<number>;
  title: string;
  created_at: Generated<Timestamp>;
}

export interface MessagesTable {
  id: Generated<number>;
  conversation_id: number;
  role: string;
  content: string;
  created_at: Generated<Timestamp>;
}

// All previously stubbed tables now have proper Kysely interfaces above —
// the `Stub = Record<string, unknown>` placeholder type has been removed.

// Task #136 — per-org metering, quotas, chargeback. Migration 0035.
export type MeteringEventKind =
  | "ai_tokens_in"
  | "ai_tokens_out"
  | "ai_request"
  | "conversion_minutes"
  | "storage_bytes_written"
  | "sidecar_minutes";

export interface MeteringEventsTable {
  id: Generated<string>;
  org_id: string;
  event_kind: MeteringEventKind;
  /** BIGINT — Kysely returns it as `string | number` depending on driver; treat as number. */
  amount: ColumnType<number, number, number>;
  job_id: string | null;
  /** Precomputed 'YYYY-MM' for fast monthly rollups. */
  period_ym: string;
  occurred_at: Generated<Timestamp>;
  created_at: Generated<Timestamp>;
}

export interface MeteringQuotasTable {
  org_id: string;
  event_kind: MeteringEventKind;
  cap_per_month: ColumnType<number, number, number>;
  updated_at: Generated<Timestamp>;
  updated_by: string | null;
}

export interface Database {
  users: UsersTable;
  user_invitations: UserInvitationsTable;
  user_tool_state: UserToolStateTable;
  conversion_jobs: ConversionJobsTable;
  retention_purge_jobs: RetentionPurgeJobsTable;
  retention_purge_objects: RetentionPurgeObjectsTable;
  retention_purge_sweeps: RetentionPurgeSweepsTable;
  conversion_approvals: ConversionApprovalsTable;
  audit_logs: AuditLogsTable;
  saml_request_cache: SamlRequestCacheTable;
  app_settings: AppSettingsTable;
  fabric_movement_items: FabricMovementItemsTable;
  movement_phi_acks: MovementPhiAcksTable;
  sessions: SessionsTable;
  metering_events: MeteringEventsTable;
  metering_quotas: MeteringQuotasTable;

  notification_preferences: NotificationPreferencesTable;
  data_mappings: DataMappingsTable;
  data_sources: DataSourcesTable;
  dependencies: DependenciesTable;
  expressions: ExpressionsTable;
  migration_phases: MigrationPhasesTable;
  phase_assignments: PhaseAssignmentsTable;
  integration_connections: IntegrationConnectionsTable;
  qlik_apps: QlikAppsTable;
  powerbi_workspaces: PowerbiWorkspacesTable;
  deployments: DeploymentsTable;
  validation_rules: ValidationRulesTable;
  validation_results: ValidationResultsTable;
  section_access_rules: SectionAccessRulesTable;
  rls_mappings: RlsMappingsTable;
  load_scripts: LoadScriptsTable;
  script_transformations: ScriptTransformationsTable;
  data_lineage: DataLineageTable;
  visual_mappings: VisualMappingsTable;
  theme_definitions: ThemeDefinitionsTable;
  model_analysis: ModelAnalysisTable;
  optimization_recommendations: OptimizationRecommendationsTable;
  regression_tests: RegressionTestsTable;
  test_runs: TestRunsTable;
  test_schedules: TestSchedulesTable;
  migration_metrics: MigrationMetricsTable;
  roi_tracking: RoiTrackingTable;
  adoption_analytics: AdoptionAnalyticsTable;
  compliance_certifications: ComplianceCertificationsTable;
  risk_scores: RiskScoresTable;
  communications: CommunicationsTable;
  checklist_items: ChecklistItemsTable;
  training_schedules: TrainingSchedulesTable;
  export_history: ExportHistoryTable;
  source_systems: SourceSystemsTable;
  data_lineage_nodes: DataLineageNodesTable;
  data_lineage_edges: DataLineageEdgesTable;
  dashboard_source_mappings: DashboardSourceMappingsTable;
  credential_inventory: CredentialInventoryTable;
  source_system_impact: SourceSystemImpactTable;
  orphaned_data: OrphanedDataTable;
  chat_conversations: ChatConversationsTable;
  chat_messages: ChatMessagesTable;
  user_preferences: UserPreferencesTable;
  smart_alerts: SmartAlertsTable;
  chat_wizards: ChatWizardsTable;
  shared_conversations: SharedConversationsTable;
  migration_projects: MigrationProjectsTable;
  conversion_results: ConversionResultsTable;
  ai_recommendations: AiRecommendationsTable;
  comments: CommentsTable;
  activity_feed: ActivityFeedTable;
  approval_workflows: ApprovalWorkflowsTable;
  task_assignments: TaskAssignmentsTable;
  migration_templates: MigrationTemplatesTable;
  expression_patterns: ExpressionPatternsTable;
  user_behavior: UserBehaviorTable;
  conversations: ConversationsTable;
  messages: MessagesTable;
  watch_folder_ingests: WatchFolderIngestsTable;
  qvd_source_registry: QvdSourceRegistryTable;
  qvd_registry_suggestions: QvdRegistrySuggestionsTable;
  job_qvd_index: JobQvdIndexTable;
  qvd_collision_dismissals: QvdCollisionDismissalsTable;
  qvd_inventory_reviews: QvdInventoryReviewsTable;
  qvd_registry_probe_history: QvdRegistryProbeHistoryTable;
  qvd_registry_rebind_suggestions: QvdRegistryRebindSuggestionsTable;
  ai_dax_suggestions: AiDaxSuggestionsTable;
  pbix_postprocess_jobs: PbixPostprocessJobsTable;
  visual_baselines: VisualBaselinesTable;
  visual_fidelity_jobs: VisualFidelityJobsTable;
  visual_fidelity_pages: VisualFidelityPagesTable;
  measure_fidelity_samples: MeasureFidelitySamplesTable;
  lineage_dispatch_outbox: LineageDispatchOutboxTable;
}

// Task #86 (schema) + Task #106 (orchestrator) — per-measure data-sample
// fidelity comparison. One row per (job_id, measure_name,
// dimension_signature). See migration 0028 + `docs/measured-fidelity.md`.
export interface MeasureFidelitySamplesTable {
  id: Generated<string>;
  job_id: string;
  measure_name: string;
  dimension_signature: string;
  qlik_value: number | null;
  pbix_value: number | null;
  match_pct: number | null;
  status: Generated<
    "pending" | "matched" | "mismatched" | "qlik_error" | "pbix_error" | "manual"
  >;
  error_message: string | null;
  captured_at: Generated<Timestamp>;
}

// Task #78 — OpenLineage outbox. One row per attempted RunEvent
// dispatch, see migration 0025 + `docs/lineage.md`.
export interface LineageDispatchOutboxTable {
  id: Generated<string>;
  run_id: string;
  job_id: string | null;
  provider: string;
  payload: string;
  status: Generated<"pending" | "dispatched" | "failed">;
  attempts: Generated<number>;
  last_error: string | null;
  created_at: Generated<Timestamp>;
  dispatched_at: Timestamp | null;
}

// Task #62 — visual fidelity smoke test (Qlik vs Power BI per-page diff).
// See migration 0016. `visual_baselines` carries one row per Qlik sheet
// screenshot; `visual_fidelity_jobs` is the outer queue polled by the
// Windows render sidecar; `visual_fidelity_pages` holds the per-page
// render + diff result.
export interface VisualBaselinesTable {
  id: Generated<string>;
  job_id: string;
  sheet_id: string;
  sheet_name: string;
  image_object_key: string;
  width: number | null;
  height: number | null;
  source: Generated<"qlik_rest" | "manual" | "unavailable">;
  captured_at: Generated<Timestamp>;
}

export interface VisualFidelityJobsTable {
  id: Generated<string>;
  job_id: string;
  status: Generated<
    | "pending"
    | "running"
    | "passed"
    | "partial"
    | "render_failed"
    | "sidecar_error"
    | "no_baseline"
  >;
  output_file_path: string;
  output_file_name: string;
  worker_id: string | null;
  claimed_at: Timestamp | null;
  completed_at: Timestamp | null;
  error_message: string | null;
  pages_total: number | null;
  pages_passed: number | null;
  pages_review: number | null;
  render_log: string | null;
  details: string | null;
  attempts: Generated<number>;
  created_at: Generated<Timestamp>;
}

export interface VisualFidelityPagesTable {
  id: Generated<string>;
  fidelity_job_id: string;
  job_id: string;
  page_name: string;
  matched_sheet_id: string | null;
  render_object_key: string | null;
  baseline_object_key: string | null;
  heatmap_object_key: string | null;
  ssim_score: number | null;
  pixel_diff_score: number | null;
  combined_score: number | null;
  requires_review: Generated<boolean>;
  diff_status: Generated<
    "pending" | "passed" | "review" | "no_baseline" | "render_failed" | "diff_failed"
  >;
  error_message: string | null;
  width: number | null;
  height: number | null;
  created_at: Generated<Timestamp>;
}

// Task #61: per-(conversion_job) Windows sidecar postprocess record.
// Worker enqueues `pending` after PBIX generation; the standalone
// Windows agent claims, opens with Tabular Editor, refreshes, and
// reports a terminal status back. See migration 0015.
export interface PbixPostprocessJobsTable {
  id: Generated<string>;
  job_id: string;
  status: Generated<
    | "pending"
    | "running"
    | "passed"
    | "refresh_failed"
    | "measure_compile_failed"
    | "desktop_open_failed"
    | "sidecar_error"
  >;
  output_file_path: string;
  output_file_name: string;
  worker_id: string | null;
  claimed_at: Timestamp | null;
  completed_at: Timestamp | null;
  error_message: string | null;
  validated_pbix_path: string | null;
  postprocess_log: string | null;
  details: string | null;
  attempts: Generated<number>;
  created_at: Generated<Timestamp>;
}

// Task #58: per-(registry_id, candidate) one-click rebind proposals.
// The drift detector queries the upstream's information schema for
// similarly-named tables when a row goes table_missing, scores each
// candidate, and writes pending rows here for the admin to accept.
export interface QvdRegistryRebindSuggestionsTable {
  id: Generated<string>;
  registry_id: string;
  candidate_schema: string | null;
  candidate_table: string;
  confidence: Generated<"high" | "medium" | "low">;
  score: number;
  reason: string | null;
  signature: string;
  status: Generated<"pending" | "accepted" | "dismissed">;
  reviewed_by: string | null;
  reviewed_at: Timestamp | null;
  created_at: Generated<Timestamp>;
}

// Task #55: per-(job, expression) AI-proposed DAX. Worker writes
// `proposed` rows after every conversion with flagged expressions;
// analysts flip them to `accepted` or `rejected` from the conversion
// report. See migration 0010 for the table rationale.
export interface AiDaxSuggestionsTable {
  id: Generated<string>;
  job_id: string;
  expression_name: string;
  qlik_expression: string;
  proposed_dax: string;
  confidence: Generated<"high" | "medium" | "low">;
  reasoning: string | null;
  context_snapshot: string | null;
  status: Generated<"proposed" | "accepted" | "rejected">;
  decided_by: string | null;
  decided_at: Timestamp | null;
  model: string | null;
  created_at: Generated<Timestamp>;
}

// Task #44: append-only per-row probe history. Trimmed to the most
// recent N rows per registry_id after every insert batch; see
// migration 0009 for rationale.
export interface QvdRegistryProbeHistoryTable {
  id: Generated<string>;
  registry_id: string;
  status: string;
  message: string | null;
  duration_ms: Generated<number>;
  checked_at: Generated<Timestamp>;
  // Task #413: verification level for this probe (NULL on legacy rows).
  verification: string | null;
}

export interface QvdRegistrySuggestionsTable {
  id: Generated<string>;
  filename_pattern: string;
  upstream_kind:
    | "sql_server"
    | "postgres"
    | "mysql"
    | "oracle"
    | "odbc"
    | "parquet"
    | "csv";
  upstream_config: string;
  // Task #417 (migration 0053 / sqlite 0006) — STORE directory the miner
  // observed; carried onto the registry entry when accepted.
  source_dir_path: string | null;
  source_job_id: string | null;
  source_line: number | null;
  confidence: Generated<"high" | "medium" | "low">;
  signature: string;
  status: Generated<"pending" | "accepted" | "dismissed">;
  reviewed_by: string | null;
  reviewed_at: Timestamp | null;
  created_at: Generated<Timestamp>;
}

/**
 * Task #390 — per-job QVD fact index (migration 0049 / sqlite 0002).
 *
 * One row per (job, relation, basename) mined from the job's
 * conversion_report at write time, so the producer lookup
 * (`findJobsStoringQvds`) and the registry-impact scan
 * (`findJobsAffectedByRegistryEntry`) are single indexed queries instead of
 * a full-history conversion_report rescan. Rows are replaced wholesale in
 * the same transaction as every conversion_report write
 * (server/storage/jobQvdIndexSync.ts) and cascade-delete with the job.
 */
export interface JobQvdIndexTable {
  id: Generated<string>;
  job_id: string;
  /**
   * 'store' = the load script STOREs INTO this .qvd basename (producer fact);
   * 'ref'   = the script touches this basename anywhere (LOAD or STORE) — or,
   *           for standalone .qvd uploads with no script, the uploaded file
   *           itself.
   */
  relation: "store" | "ref";
  /** Original-case basename as first seen in the script. */
  basename: string;
  /** Lowercased lookup key (all matching is case-insensitive). */
  basename_lower: string;
  /** Extraction order — preserves the legacy matchedQvds ordering. */
  ord: number;
  /** Denormalized mFidelity.counts.placeholder from the owning report. */
  placeholder_count: number;
  /**
   * Task #400 — per-BASENAME fidelity attribution (placeholder_count above is
   * the job-level total). qvd-kind mFidelity tables whose qvdBasename matches
   * this row: any fidelity / real subset / placeholder subset. 0 on rows
   * stamped before migration 0050 until the _v2 re-index backfills them.
   */
  qvd_table_count: Generated<number>;
  qvd_real_count: Generated<number>;
  qvd_placeholder_count: Generated<number>;
  /**
   * Task #412 — JSON array of distinct directory parts this basename was
   * referenced from in the job's script (collision evidence). NULL = no path
   * evidence: bare references, the scriptless fallback row, or a row stamped
   * before migration 0051/_v3 re-indexed it.
   */
  dir_paths: string | null;
  /**
   * Task #412 — sha256 of the uploaded file's bytes; ONLY on the scriptless
   * standalone-.qvd fallback row (there the source hash IS the QVD content).
   */
  content_sha256: string | null;
  /** Task #412 — QVD header table name, same fallback-row-only rule. */
  qvd_table_name: string | null;
  created_at: Timestamp;
}

/**
 * Task #412 — one row per basename whose name-collision warning an admin
 * dismissed. `signature` fingerprints the evidence set that was on screen
 * (sorted dirs + content hashes + table names); the detector resurfaces the
 * warning when fresh evidence no longer matches it.
 */
export interface QvdCollisionDismissalsTable {
  basename_lower: string;
  signature: string;
  dismissed_by: string | null;
  note: string | null;
  dismissed_at: Generated<Timestamp>;
}

/**
 * Task #449 — one row per conversion job whose flagged QVD inventory a
 * reviewer confirmed. `script_sha256` binds the confirmation to the exact
 * load-script text (a re-conversion goes stale automatically);
 * `added_refs` is a JSON array of {basename, dirPaths} merged into
 * job_qvd_index while the confirmation is fresh. See migration 0054.
 */
export interface QvdInventoryReviewsTable {
  job_id: string;
  script_sha256: string;
  added_refs: string | null;
  note: string | null;
  confirmed_by: string | null;
  confirmed_at: Generated<Timestamp>;
}

export interface WatchFolderIngestsTable {
  id: Generated<string>;
  folder_path: string;
  file_path: string;
  file_name: string;
  sha256: string;
  size_bytes: number;
  job_id: string | null;
  status: Generated<"queued" | "failed" | "duplicate">;
  error_message: string | null;
  host: string | null;
  ingested_at: Generated<Timestamp>;
}

export interface QvdSourceRegistryTable {
  id: Generated<string>;
  filename_pattern: string;
  upstream_kind:
    | "sql_server"
    | "postgres"
    | "mysql"
    | "oracle"
    | "odbc"
    | "parquet"
    | "csv";
  upstream_config: string;
  // Task #417 (migration 0053 / sqlite 0006) — composite-identity pins.
  // NULL = not pinned; such mappings match by basename only.
  source_dir_path: string | null;
  content_sha256: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
  // Task #37: latest drift-probe result, persisted by both the manual
  // `/validate` button and the nightly scheduled job. NULL until the
  // entry has been probed at least once.
  last_status: string | null;
  last_message: string | null;
  last_checked_at: Timestamp | null;
  last_duration_ms: number | null;
  // Task #413: verification level of the last probe (NULL = legacy row,
  // classify as unverified).
  last_verification: string | null;
}
