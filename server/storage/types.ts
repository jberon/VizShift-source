import type { AuditWritePayload } from "../audit/chain";
import type {
  User,
  InsertUser,
  ConversionJob,
  InsertConversionJob,
  AuditLog,
  InsertAuditLog,
  DataMapping,
  InsertDataMapping,
  DashboardStats,
  DataSource,
  InsertDataSource,
  Dependency,
  InsertDependency,
  Expression,
  InsertExpression,
  MigrationPhase,
  InsertMigrationPhase,
  PhaseAssignment,
  InsertPhaseAssignment,
  IntegrationConnection,
  InsertIntegrationConnection,
  QlikApp,
  InsertQlikApp,
  PowerbiWorkspace,
  InsertPowerbiWorkspace,
  Deployment,
  InsertDeployment,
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
  MigrationMetrics,
  InsertMigrationMetrics,
  RoiTracking,
  InsertRoiTracking,
  AdoptionAnalytics,
  InsertAdoptionAnalytics,
  ComplianceCertification,
  InsertComplianceCertification,
  RiskScore,
  InsertRiskScore,
  Communication,
  InsertCommunication,
  ChecklistItem,
  InsertChecklistItem,
  TrainingSchedule,
  InsertTrainingSchedule,
  NotificationPreferences,
  InsertNotificationPreferences,
  ExportHistory,
  InsertExportHistory,
  ChatConversation,
  InsertChatConversation,
  ChatMessage,
  InsertChatMessage,
  UserPreferences,
  InsertUserPreferences,
  SmartAlert,
  InsertSmartAlert,
  ChatWizard,
  InsertChatWizard,
  SharedConversation,
  InsertSharedConversation,
  UserInvitation,
  InsertUserInvitation,
  UserToolState,
} from "@shared/schema";

import type { AcceptInvitationResult } from "./invitations";

import type {
  DuplicateDetectionReport,
  DataQualityReport,
  ChangeImpactReport,
} from "@shared/analytics";

export interface IStorage {
  getDuplicateGroups(): Promise<DuplicateDetectionReport>;
  getDataQualityReport(): Promise<DataQualityReport>;
  getChangeImpact(): Promise<ChangeImpactReport>;

  getUser(id: string): Promise<User | undefined>;
  getUsers(): Promise<User[]>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  /**
   * Atomically create the first administrator only while the users table is
   * empty (transaction + exclusive applock). Returns `null` if any user
   * already exists — the fail-closed guarantee behind /api/auth/bootstrap.
   */
  bootstrapFirstAdmin(user: InsertUser): Promise<User | null>;

  // Task #286 — per-user persisted tool state (planners / calculators).
  getUserToolState(userKey: string, toolKey: string): Promise<UserToolState | undefined>;
  upsertUserToolState(
    userKey: string,
    toolKey: string,
    state: string,
    expectedRevision: number,
  ): Promise<{ saved: UserToolState } | { conflict: UserToolState }>;

  // Task #279 — admin-managed one-time invite links.
  createUserInvitation(invite: InsertUserInvitation): Promise<UserInvitation>;
  getUserInvitations(): Promise<UserInvitation[]>;
  getUserInvitation(id: string): Promise<UserInvitation | undefined>;
  getUserInvitationByTokenHash(tokenHash: string): Promise<UserInvitation | undefined>;
  revokeUserInvitation(id: string): Promise<UserInvitation | null>;
  /**
   * Atomic accept: re-validate the invite, re-check username availability,
   * create the user, and stamp accepted_at — one transaction under an
   * exclusive applock so one link can never mint two accounts.
   */
  acceptUserInvitation(input: {
    tokenHash: string;
    username: string;
    hashedPassword: string;
  }): Promise<AcceptInvitationResult>;

  /**
   * Task #77 — `scope` filter pushes the ABAC predicate down to SQL so a
   * scoped user only ever sees rows they could individually GET. `null`
   * means "no scope filter" (admins or unrestricted users); otherwise
   * the call AND-joins department + data-class allowlists.
   */
  getConversionJobs(opts?: {
    limit?: number;
    offset?: number;
    scope?: import("../middleware/scope").ScopeContext | null;
  }): Promise<ConversionJob[]>;
  getConversionJobsCount(opts?: {
    scope?: import("../middleware/scope").ScopeContext | null;
  }): Promise<number>;
  getConversionJob(id: string): Promise<ConversionJob | undefined>;
  /**
   * Task #416 — object-storage entitlement lookup for `GET /objects/*`.
   * Exact-matches an object path against every column that references
   * stored blobs (job source/output, scheduled uploads, postprocess and
   * visual-fidelity artifacts, visual baselines) and returns the
   * submitters of the owning jobs. `matched` distinguishes "path unknown
   * to the app" from "known but ownerless" — both deny for non-admins.
   */
  listObjectPathSubmitters(objectPath: string): Promise<{
    matched: boolean;
    submitters: string[];
  }>;
  createConversionJob(job: InsertConversionJob): Promise<ConversionJob>;
  updateConversionJob(id: string, updates: Partial<ConversionJob>): Promise<ConversionJob | undefined>;
  deleteConversionJob(id: string): Promise<void>;
  /**
   * Task #294: set-based bulk delete (one transaction, chunked IN-lists)
   * for bulk cleanup paths — avoids N sequential per-job transactions.
   */
  deleteConversionJobs(ids: string[]): Promise<void>;
  claimNextPendingJob(workerId: string): Promise<ConversionJob | null>;
  /**
   * Task #8: batch-claim variant. Returns up to `batchSize` jobs in a single
   * round-trip. Priority order is preserved; concurrent workers see disjoint
   * subsets thanks to `WITH (UPDLOCK, READPAST, ROWLOCK)`. Returns an empty
   * array when the queue is idle.
   */
  claimNextPendingJobs(workerId: string, batchSize: number): Promise<ConversionJob[]>;
  reapStalledJobs(opts: { staleMs: number; action?: "requeue" | "fail" }): Promise<{
    reapedJobIds: string[];
    requeuedCount: number;
    failedCount: number;
  }>;
  heartbeatJob(jobId: string, workerId: string, expectedGeneration?: number): Promise<boolean>;
  recoverOrphanedJobs(): Promise<{ recoveredJobIds: string[] }>;
  /** Atomically retry only a failed conversion that has never been purged. */
  retryFailedConversionJob(id: string): Promise<ConversionJob | undefined>;
  // Sprint #8 admin + observability:
  forceRequeueJob(
    id: string,
    opts?: { overrideLifetimeCap?: boolean },
  ): Promise<ConversionJob | undefined>;
  forceRequeueJobWithAudit(args: {
    id: string;
    overrideLifetimeCap?: boolean;
    audit: import("../audit/chain").AuditWritePayload;
  }): Promise<ConversionJob | undefined>;
  /**
   * Run worker-originated derived writes and their audits under the same
   * transaction as an atomic (job, worker, generation) lease assertion.
   * Returns null without invoking mutate when the attempt is stale.
   */
  runConversionAttemptMutation<T>(args: {
    jobId: string;
    workerId: string;
    expectedGeneration: number;
    mutate: (storage: IStorage) => Promise<T>;
    buildAudits?: (result: T) => import("../audit/chain").AuditWritePayload[];
  }): Promise<T | null>;
  /**
   * Run post-completion publications only while the conversion row is still
   * terminal at the generation that completed it.
   */
  runCompletedConversionMutation<T>(args: {
    jobId: string;
    expectedGeneration: number;
    mutate: (storage: IStorage) => Promise<T>;
    buildAudits?: (result: T) => import("../audit/chain").AuditWritePayload[];
  }): Promise<T | null>;
  insertLineageOutbox(args: {
    runId: string;
    jobId: string | null;
    provider: string;
    payload: unknown;
  }): Promise<import("../services/lineage/outbox").OutboxRow>;
  markLineageOutboxDispatched(id: string, attempts: number): Promise<void>;
  markLineageOutboxFailed(id: string, error: string, attempts: number): Promise<void>;
  bumpLineageOutboxAttempt(id: string, attempts: number, error: string): Promise<void>;
  recordMeteringEvent(
    input: import("../services/metering").RecordEventInput,
  ): Promise<void>;
  /** Sprint #8 ownership-guarded update used by the processor. */
  updateOwnedJob(
    id: string,
    workerId: string,
    updates: Partial<ConversionJob>,
    expectedGeneration?: number,
  ): Promise<ConversionJob | undefined>;
  updateOwnedJobWithAudit(args: {
    jobId: string;
    workerId: string;
    expectedGeneration: number;
    updates: Partial<ConversionJob>;
    audit: import("../audit/chain").AuditWritePayload;
  }): Promise<ConversionJob | undefined>;
  /**
   * Sprint #14: atomic completion + auto-validation-suite regeneration +
   * audit chain inserts in one SQL Server transaction. Returns null when
   * the ownership guard fails (admin force-requeue/force-fail won the
   * race). See `server/storage/jobs.ts` for the full rationale.
   */
  completeConversionJobWithSuite(args: {
    jobId: string;
    workerId: string | null;
    expectedGeneration?: number;
    updates: Partial<ConversionJob>;
    autoRules: InsertValidationRule[];
    audits: import("../audit/chain").AuditWritePayload[];
  }): Promise<{
    job: ConversionJob;
    deletedAutoRules: number;
    createdAutoRules: number;
  } | null>;
  forceFailJob(id: string, reason: string): Promise<ConversionJob | undefined>;
  getWorkerHealth(): Promise<{
    workerId: string;
    jobCount: number;
    oldestClaimAgeMs: number;
    oldestJobId: string;
  }[]>;
  getJobStats(opts: { staleMs: number }): Promise<{
    pending: number;
    inFlight: number;
    failed: number;
    completed: number;
    stalled: number;
    activeWorkers: number;
  }>;
  /**
   * Task #293 — PHI retention sweep. Read side: terminal jobs past the
   * retention cutoff with every object path the sweep must delete.
   */
  listRetentionCandidates(opts: {
    cutoff: Date;
    limit: number;
  }): Promise<import("./jobs").RetentionCandidate[]>;
  discoverRetentionPurgeJobs(opts: {
    cutoff: Date;
    limit: number;
  }): Promise<import("./jobs").RetentionPurgeJob[]>;
  claimRetentionPurgeJobs(opts: {
    workerId: string;
    now: Date;
    leaseMs: number;
    limit: number;
  }): Promise<import("./jobs").RetentionPurgeJob[]>;
  renewRetentionPurgeJobLease(opts: {
    purgeJobId: string;
    workerId: string;
    generation: number;
    now: Date;
    leaseMs: number;
  }): Promise<Date | null>;
  startRetentionPurgeObject(opts: {
    objectId: string;
    purgeJobId: string;
    workerId: string;
    generation: number;
    now: Date;
  }): Promise<boolean>;
  ackRetentionPurgeObjectSuccess(opts: {
    objectId: string;
    workerId: string;
    generation: number;
    now: Date;
  }): Promise<boolean>;
  ackRetentionPurgeObjectFailure(opts: {
    objectId: string;
    workerId: string;
    generation: number;
    now: Date;
    state: "retryable_failed" | "terminal_failed";
    nextAttemptAt: Date | null;
    error: unknown;
  }): Promise<boolean>;
  finishRetentionPurgeJob(opts: {
    purgeJobId: string;
    workerId: string;
    generation: number;
    now: Date;
    audit: import("../audit/chain").AuditWritePayload;
    remediatedDrift?: boolean;
  }): Promise<import("./jobs").RetentionPurgeState | null>;
  listRetentionPurgeReconciliation(opts: {
    limit: number;
  }): Promise<Array<import("./jobs").RetentionPurgeObject & {
    conversionJobId: string;
    jobName: string;
    parentState: import("./jobs").RetentionPurgeState;
  }>>;
  recordRetentionPurgeReconciliation(opts: {
    objectId: string;
    expectedState: import("./jobs").RetentionPurgeState;
    result: Exclude<import("./jobs").RetentionReconciliationState, "unchecked">;
    now: Date;
    error?: unknown;
  }): Promise<boolean>;
  startRetentionPurgeSweep(opts: {
    workerId: string;
    now: Date;
  }): Promise<import("./jobs").RetentionPurgeSweep>;
  finishRetentionPurgeSweep(opts: {
    sweepId: string;
    workerId: string;
    now: Date;
    status: "succeeded" | "failed";
    discoveredJobs: number;
    claimedJobs: number;
    deletedObjects: number;
    retryableFailures: number;
    terminalFailures: number;
    reconciliationDrift: number;
    reconciliationUnknown: number;
    error?: unknown;
  }): Promise<import("./jobs").RetentionPurgeSweep | null>;
  getRetentionPurgeStatus(opts: {
    cutoff: Date;
    operatorLimit?: number;
  }): Promise<{
    parentsByState: Record<import("./jobs").RetentionPurgeState, number>;
    objectsByState: Record<import("./jobs").RetentionPurgeState, number>;
    oldestUnfinishedEligibleAt: Date | null;
    nextAttemptAt: Date | null;
    lastSuccessfulAt: Date | null;
    driftCount: number;
    unknownCount: number;
    latestSweepAt: Date | null;
    latestSuccessfulSweepAt: Date | null;
    latestSweep: import("./jobs").RetentionPurgeSweep | null;
    operatorItems: Array<Record<string, unknown>>;
  }>;
  /**
   * Task #293 — write side: single transaction stamping `blobs_purged_at`,
   * nulling PHI path/envelope columns, and appending ONE chained
   * `retention_purged` audit row for the batch. Call ONLY for jobs whose
   * blob deletions all succeeded. Returns ids actually marked.
   */
  markJobsBlobsPurged(args: {
    jobIds: string[];
    audit: import("../audit/chain").AuditWritePayload;
  }): Promise<string[]>;
  /** Task #293 — read-only counts for the admin retention card. */
  getRetentionCounts(opts: {
    cutoff: Date | null;
  }): Promise<{ terminalJobs: number; purgedJobs: number; eligibleJobs: number }>;

  /**
   * Task #79 — sidecar liveness aggregator. Returns one snapshot
   * per sidecar (pbix postprocess + visual fidelity), used by the
   * Conversion Report banner and the Prometheus
   * `vizshift_*_queue_depth` gauges.
   */
  getSidecarStatus(opts?: {
    postprocessTokenSet?: boolean;
    visualFidelityTokenSet?: boolean;
  }): Promise<import("./sidecarStatus").SidecarStatusSnapshot>;

  getAuditLogs(opts?: {
    limit?: number;
    offset?: number;
    /** Task #137 — server-side filter by action so /history and the
     * historical (as-of) effective-permissions resolver stay correct
     * in busy tenants without paginating across the entire log. */
    action?: string;
    createdBefore?: Date;
    /** Task #251 — keyset (seek) cursor. When set, offset is ignored and
     * the query seeks past `(beforeCreatedAt, beforeId)` in `(created_at,
     * id)` DESC order — constant-cost deep pagination over the append-only
     * audit table. */
    cursor?: { beforeCreatedAt: Date; beforeId: string };
  }): Promise<AuditLog[]>;
  getAuditLogsCount(): Promise<number>;
  createAuditLog(log: InsertAuditLog): Promise<AuditLog>;

  // App settings (encrypted-at-rest key/value, currently used for OpenAI creds).
  getAppSetting(key: string): Promise<{ key: string; value: string; updatedAt: Date; updatedBy: string | null } | undefined>;
  setAppSetting(key: string, encryptedValue: string, updatedBy: string | null): Promise<void>;
  /**
   * Atomically insert an app setting without replacing an existing value.
   * Returns false only when the key already exists.
   */
  createAppSettingIfAbsent(
    key: string,
    encryptedValue: string,
    updatedBy: string | null,
  ): Promise<boolean>;
  deleteAppSetting(key: string): Promise<boolean>;
  /** Task #38: list all settings whose `key` starts with `prefix`. */
  listAppSettingsWithPrefix(prefix: string): Promise<Array<{ key: string; value: string; updatedAt: Date; updatedBy: string | null }>>;
  /** Sprint #9: used by OIDC sign-in to keep DB role in sync with IdP claim. */
  updateUserRole(userId: string, role: "admin" | "analyst" | "viewer"): Promise<void>;
  /**
   * Task #77 — persist ABAC allowlists from SSO claims. `null` = no
   * restriction (admin-equivalent). `undefined` keys are no-ops.
   */
  updateUserScope(
    userId: string,
    scope: {
      departmentAllowlist?: string[] | null;
      dataClassAllowlist?: string[] | null;
      // Migration 0024 — durable override flag. `true` makes the
      // OIDC/SAML strategies skip scope re-sync; `false` clears it;
      // `undefined` leaves the flag unchanged (used by SSO sync).
      markOverridden?: boolean;
      overriddenBy?: string | null;
    },
  ): Promise<void>;
  /** Sprint #9: walk the audit chain and report any tamper. */
  verifyAuditChain(opts?: { since?: Date; until?: Date }): Promise<import("../audit/chain").VerifyResult>;

  getDataMappings(jobId: string): Promise<DataMapping[]>;
  createDataMapping(mapping: InsertDataMapping): Promise<DataMapping>;
  createDataMappings(mappings: InsertDataMapping[]): Promise<DataMapping[]>;
  /**
   * Task #553 — atomically REPLACE a job's data mappings (delete + insert
   * in one transaction), making the mid-conversion mapping write idempotent
   * across worker crash/requeue. With `ownerWorkerId` and/or
   * `expectedGeneration` set, writes nothing and returns null unless its
   * ownership fence still matches.
   */
  replaceDataMappingsForJob(
    jobId: string,
    mappings: InsertDataMapping[],
    opts?: { ownerWorkerId?: string; expectedGeneration?: number },
  ): Promise<DataMapping[] | null>;

  getDashboardStats(): Promise<DashboardStats>;

  getDataSources(): Promise<DataSource[]>;
  getDataSource(id: string): Promise<DataSource | undefined>;
  createDataSource(source: InsertDataSource): Promise<DataSource>;
  updateDataSource(id: string, updates: Partial<DataSource>): Promise<DataSource | undefined>;
  deleteDataSource(id: string): Promise<boolean>;

  getDependencies(): Promise<Dependency[]>;
  getDependenciesByJob(jobId: string): Promise<Dependency[]>;
  getDependenciesBySource(sourceId: string): Promise<Dependency[]>;
  createDependency(dep: InsertDependency): Promise<Dependency>;
  deleteDependency(id: string): Promise<boolean>;

  getExpressions(opts?: { limit?: number; offset?: number }): Promise<Expression[]>;
  getExpressionsCount(): Promise<number>;
  getExpression(id: string): Promise<Expression | undefined>;
  getExpressionsByJob(jobId: string): Promise<Expression[]>;
  createExpression(expr: InsertExpression): Promise<Expression>;
  updateExpression(id: string, updates: Partial<Expression>): Promise<Expression | undefined>;
  deleteExpression(id: string): Promise<void>;

  getMigrationPhases(): Promise<MigrationPhase[]>;
  getMigrationPhase(id: string): Promise<MigrationPhase | undefined>;
  createMigrationPhase(phase: InsertMigrationPhase): Promise<MigrationPhase>;
  updateMigrationPhase(id: string, updates: Partial<MigrationPhase>): Promise<MigrationPhase | undefined>;
  deleteMigrationPhase(id: string): Promise<void>;

  getPhaseAssignments(): Promise<PhaseAssignment[]>;
  getPhaseAssignmentsByPhase(phaseId: string): Promise<PhaseAssignment[]>;
  getPhaseAssignmentByJob(jobId: string): Promise<PhaseAssignment | undefined>;
  createPhaseAssignment(assignment: InsertPhaseAssignment): Promise<PhaseAssignment>;
  updatePhaseAssignment(id: string, updates: Partial<PhaseAssignment>): Promise<PhaseAssignment | undefined>;
  deletePhaseAssignment(id: string): Promise<void>;

  getIntegrationConnections(): Promise<IntegrationConnection[]>;
  getIntegrationConnection(id: string): Promise<IntegrationConnection | undefined>;
  getIntegrationConnectionByType(type: string): Promise<IntegrationConnection | undefined>;
  createIntegrationConnection(connection: InsertIntegrationConnection): Promise<IntegrationConnection>;
  updateIntegrationConnection(id: string, updates: Partial<IntegrationConnection>): Promise<IntegrationConnection | undefined>;
  deleteIntegrationConnection(id: string): Promise<void>;

  getQlikApps(connectionId: string): Promise<QlikApp[]>;
  createQlikApp(app: InsertQlikApp): Promise<QlikApp>;
  deleteQlikAppsByConnection(connectionId: string): Promise<void>;

  getPowerbiWorkspaces(connectionId: string): Promise<PowerbiWorkspace[]>;
  createPowerbiWorkspace(workspace: InsertPowerbiWorkspace): Promise<PowerbiWorkspace>;
  deletePowerbiWorkspacesByConnection(connectionId: string): Promise<void>;

  getDeployments(): Promise<Deployment[]>;
  getDeploymentsByJob(jobId: string): Promise<Deployment[]>;
  createDeployment(deployment: InsertDeployment): Promise<Deployment>;
  updateDeployment(id: string, updates: Partial<Deployment>): Promise<Deployment | undefined>;

  getValidationRules(scope?: import("../middleware/scope").ScopeContext | null): Promise<ValidationRule[]>;
  getValidationRulesByJob(jobId: string): Promise<ValidationRule[]>;
  getValidationRule(id: string): Promise<ValidationRule | undefined>;
  createValidationRule(rule: InsertValidationRule): Promise<ValidationRule>;
  updateValidationRule(id: string, updates: Partial<ValidationRule>): Promise<ValidationRule | undefined>;
  deleteValidationRule(id: string): Promise<boolean>;
  getValidationResults(ruleId: string): Promise<ValidationResult[]>;
  getAllValidationResults(scope?: import("../middleware/scope").ScopeContext | null): Promise<
    Array<ValidationResult & { ruleName: string | null }>
  >;
  createValidationResult(result: InsertValidationResult): Promise<ValidationResult>;
  /**
   * Idempotently regenerate the auto-generated validation rules for a job:
   * within a single transaction, delete every `source='auto'` rule for the
   * job, then bulk-insert the supplied rules (with `source` forced to
   * `'auto'`). Manual (`source='manual'`) rules are never touched.
   * Returns counts of deleted + created rows.
   */
  regenerateAutoValidationRules(
    jobId: string,
    rules: InsertValidationRule[],
  ): Promise<{ deleted: number; created: number }>;
  /** Aggregate counts for the validation suite of a single job. */
  getValidationSuiteSummary(
    jobId: string,
  ): Promise<{ auto: number; manual: number; total: number }>;
  /**
   * Single-query aggregate across every job with `status='completed'`.
   * Used by `/api/migration-projects/stats` to avoid an N+1 fan-out
   * over `getValidationSuiteSummary`.
   */
  getValidationSuiteAggregate(): Promise<{
    autoRulesTotal: number;
    manualRulesTotal: number;
    jobsWithAutoSuite: number;
  }>;

  getSectionAccessRules(scope?: import("../middleware/scope").ScopeContext | null): Promise<SectionAccessRule[]>;
  getSectionAccessRulesByJob(jobId: string): Promise<SectionAccessRule[]>;
  getSectionAccessRule(id: string): Promise<SectionAccessRule | undefined>;
  createSectionAccessRule(rule: InsertSectionAccessRule): Promise<SectionAccessRule>;
  updateSectionAccessRule(id: string, updates: Partial<SectionAccessRule>): Promise<SectionAccessRule | undefined>;
  deleteSectionAccessRule(id: string): Promise<boolean>;
  getRlsMappings(scope?: import("../middleware/scope").ScopeContext | null): Promise<RlsMapping[]>;
  getRlsMappingsByJob(jobId: string): Promise<RlsMapping[]>;
  getRlsMapping(id: string): Promise<RlsMapping | undefined>;
  createRlsMapping(mapping: InsertRlsMapping): Promise<RlsMapping>;
  updateRlsMapping(id: string, updates: Partial<RlsMapping>): Promise<RlsMapping | undefined>;
  deleteRlsMapping(id: string): Promise<boolean>;

  getLoadScripts(scope?: import("../middleware/scope").ScopeContext | null): Promise<LoadScript[]>;
  getLoadScriptsByJob(jobId: string): Promise<LoadScript[]>;
  getLoadScript(id: string): Promise<LoadScript | undefined>;
  createLoadScript(script: InsertLoadScript): Promise<LoadScript>;
  updateLoadScript(id: string, updates: Partial<LoadScript>): Promise<LoadScript | undefined>;
  deleteLoadScript(id: string): Promise<boolean>;
  getScriptTransformations(scriptId: string): Promise<ScriptTransformation[]>;
  getScriptTransformation(id: string): Promise<ScriptTransformation | undefined>;
  createScriptTransformation(transformation: InsertScriptTransformation): Promise<ScriptTransformation>;
  updateScriptTransformation(id: string, updates: Partial<ScriptTransformation>): Promise<ScriptTransformation | undefined>;
  getDataLineage(jobId: string): Promise<DataLineage[]>;
  createDataLineage(lineage: InsertDataLineage): Promise<DataLineage>;

  getVisualMappings(jobId: string): Promise<VisualMapping[]>;
  getVisualMapping(id: string): Promise<VisualMapping | undefined>;
  createVisualMapping(mapping: InsertVisualMapping): Promise<VisualMapping>;
  updateVisualMapping(id: string, updates: Partial<VisualMapping>): Promise<VisualMapping | undefined>;
  getThemeDefinitions(jobId: string): Promise<ThemeDefinition[]>;
  getThemeDefinition(id: string): Promise<ThemeDefinition | undefined>;
  createThemeDefinition(theme: InsertThemeDefinition): Promise<ThemeDefinition>;
  updateThemeDefinition(id: string, updates: Partial<ThemeDefinition>): Promise<ThemeDefinition | undefined>;

  getModelAnalysis(jobId: string): Promise<ModelAnalysis | undefined>;
  getModelAnalysisById(id: string): Promise<ModelAnalysis | undefined>;
  createModelAnalysis(analysis: InsertModelAnalysis): Promise<ModelAnalysis>;
  updateModelAnalysis(id: string, updates: Partial<ModelAnalysis>): Promise<ModelAnalysis | undefined>;
  getOptimizationRecommendations(analysisId: string): Promise<OptimizationRecommendation[]>;
  getOptimizationRecommendation(id: string): Promise<OptimizationRecommendation | undefined>;
  createOptimizationRecommendation(recommendation: InsertOptimizationRecommendation): Promise<OptimizationRecommendation>;
  updateOptimizationRecommendation(id: string, updates: Partial<OptimizationRecommendation>): Promise<OptimizationRecommendation | undefined>;

  getRegressionTests(scope?: import("../middleware/scope").ScopeContext | null): Promise<RegressionTest[]>;
  getRegressionTestsByJob(jobId: string): Promise<RegressionTest[]>;
  getRegressionTest(id: string): Promise<RegressionTest | undefined>;
  createRegressionTest(test: InsertRegressionTest): Promise<RegressionTest>;
  updateRegressionTest(id: string, updates: Partial<RegressionTest>): Promise<RegressionTest | undefined>;
  deleteRegressionTest(id: string): Promise<boolean>;
  getTestRuns(testId: string): Promise<TestRun[]>;
  createTestRun(run: InsertTestRun): Promise<TestRun>;
  getTestSchedules(scope?: import("../middleware/scope").ScopeContext | null): Promise<TestSchedule[]>;
  getTestSchedule(id: string): Promise<TestSchedule | undefined>;
  createTestSchedule(schedule: InsertTestSchedule): Promise<TestSchedule>;
  updateTestSchedule(id: string, updates: Partial<TestSchedule>): Promise<TestSchedule | undefined>;
  deleteTestSchedule(id: string): Promise<boolean>;

  getMigrationMetrics(): Promise<MigrationMetrics[]>;
  getLatestMigrationMetrics(): Promise<MigrationMetrics | undefined>;
  createMigrationMetrics(metrics: InsertMigrationMetrics): Promise<MigrationMetrics>;
  calculateMigrationMetrics(): Promise<MigrationMetrics>;

  getRoiTracking(): Promise<RoiTracking[]>;
  getRoiTrackingByJob(jobId: string): Promise<RoiTracking[]>;
  createRoiTracking(roi: InsertRoiTracking): Promise<RoiTracking>;
  updateRoiTracking(id: string, updates: Partial<RoiTracking>): Promise<RoiTracking | undefined>;
  deleteRoiTracking(id: string): Promise<boolean>;
  getRoiSummary(): Promise<{ totalHoursSaved: number; totalCostSavings: number; avgConversionTime: number; totalJobs: number }>;

  getAdoptionAnalytics(): Promise<AdoptionAnalytics[]>;
  getAdoptionAnalyticsByJob(jobId: string): Promise<AdoptionAnalytics | undefined>;
  createAdoptionAnalytics(analytics: InsertAdoptionAnalytics): Promise<AdoptionAnalytics>;
  updateAdoptionAnalytics(id: string, updates: Partial<AdoptionAnalytics>): Promise<AdoptionAnalytics | undefined>;
  deleteAdoptionAnalytics(id: string): Promise<boolean>;
  getAdoptionSummary(): Promise<{ totalDashboards: number; avgAdoptionRate: number; lowAdoptionCount: number; trainingNeeded: number }>;

  getComplianceCertifications(): Promise<ComplianceCertification[]>;
  getComplianceCertification(id: string): Promise<ComplianceCertification | undefined>;
  createComplianceCertification(cert: InsertComplianceCertification): Promise<ComplianceCertification>;
  updateComplianceCertification(id: string, updates: Partial<ComplianceCertification>): Promise<ComplianceCertification | undefined>;
  deleteComplianceCertification(id: string): Promise<boolean>;

  getRiskScores(): Promise<RiskScore[]>;
  getRiskScoreByJob(jobId: string): Promise<RiskScore | undefined>;
  createRiskScore(score: InsertRiskScore): Promise<RiskScore>;
  updateRiskScore(id: string, updates: Partial<RiskScore>): Promise<RiskScore | undefined>;
  deleteRiskScore(id: string): Promise<boolean>;
  calculateRiskScore(jobId: string): Promise<RiskScore>;

  getCommunications(): Promise<Communication[]>;
  getCommunication(id: string): Promise<Communication | undefined>;
  createCommunication(comm: InsertCommunication): Promise<Communication>;
  updateCommunication(id: string, updates: Partial<Communication>): Promise<Communication | undefined>;
  deleteCommunication(id: string): Promise<boolean>;

  getChecklistItems(communicationId?: string, phaseId?: string, department?: string): Promise<ChecklistItem[]>;
  createChecklistItem(item: InsertChecklistItem): Promise<ChecklistItem>;
  updateChecklistItem(id: string, updates: Partial<ChecklistItem>): Promise<ChecklistItem | undefined>;
  deleteChecklistItem(id: string): Promise<boolean>;

  getTrainingSchedules(): Promise<TrainingSchedule[]>;
  getTrainingSchedule(id: string): Promise<TrainingSchedule | undefined>;
  createTrainingSchedule(schedule: InsertTrainingSchedule): Promise<TrainingSchedule>;
  updateTrainingSchedule(id: string, updates: Partial<TrainingSchedule>): Promise<TrainingSchedule | undefined>;
  deleteTrainingSchedule(id: string): Promise<boolean>;

  /**
   * Task #550 — run `mutate` and its audit-chain rows in ONE database
   * transaction. `mutate` receives a transaction-bound storage instance:
   * every storage call made through it joins the same transaction, and the
   * `buildAudits(result)` rows are appended through the chained in-trx
   * writer before COMMIT. If the chain append fails, the whole mutation
   * rolls back — a governance change can never outlive a failed audit
   * write, and an audit row can never describe a change that didn't
   * commit. Returning `[]` skips the append (the 0-mutations-no-audit
   * bulk convention).
   *
   * Constraints: `mutate` must not open its own transaction (neither
   * provider supports nesting — the trx-bound instance throws if asked to
   * run another audited mutation) and must do all writes through the
   * supplied storage instance, never the module-level `storage`.
   */
  runAuditedMutation<T>(
    mutate: (s: IStorage) => Promise<T>,
    buildAudits: (result: T) => AuditWritePayload[],
  ): Promise<T>;

  getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined>;
  /** Owner is a dedicated required param (Task #536) — never client-supplied. */
  upsertNotificationPreferences(userId: string, prefs: InsertNotificationPreferences): Promise<NotificationPreferences>;


  getExportHistory(opts?: {
    submittedBy?: string | null;
    scope?: import("../middleware/scope").ScopeContext | null;
  }): Promise<ExportHistory[]>;
  getExportHistoryById(id: string): Promise<ExportHistory | undefined>;
  createExportHistory(data: InsertExportHistory): Promise<ExportHistory>;
  incrementExportDownloadCount(id: string): Promise<void>;

  getChatConversations(userId?: string): Promise<ChatConversation[]>;
  getChatConversation(id: string): Promise<ChatConversation | undefined>;
  /** Owner is a dedicated required field — server-derived, never from a client payload (Task #246). */
  // Owner is mandatory (Task #534): a NULL-owner conversation matches no
  // user under the strict owner compare, so storage asserts a real id and
  // the database enforces it (sqlite triggers / mssql CHECK).
  createChatConversation(conversation: InsertChatConversation & { userId: string }): Promise<ChatConversation>;
  /** Throws if `updates` carries `userId` — conversation ownership is immutable (Task #246). */
  updateChatConversation(id: string, updates: Partial<ChatConversation>): Promise<ChatConversation | undefined>;
  /**
   * When `opts.audit` is supplied (admin cross-user moderation), the delete
   * and the audit-chain append commit or roll back TOGETHER — a failed
   * chain write must not leave an unaudited deletion (Task #246). The
   * audit row is only chained when this call actually deleted a row.
   */
  deleteChatConversation(id: string, opts?: { audit?: AuditWritePayload }): Promise<void>;

  getChatMessages(conversationId: string): Promise<ChatMessage[]>;
  getChatMessage(id: string): Promise<ChatMessage | undefined>;
  /**
   * Throws when the parent conversation does not exist, and — when
   * `opts.expectOwnerUserId` is supplied — when the parent belongs to a
   * different user (strict compare; `null` means "expect ownerless").
   * Task #246: keeps cross-parent inserts impossible even for callers that
   * skip route-level guards.
   */
  createChatMessage(message: InsertChatMessage, opts?: { expectOwnerUserId?: string | null }): Promise<ChatMessage>;
  updateChatMessageFeedback(id: string, rating: number, note?: string): Promise<ChatMessage | undefined>;

  getUserPreferences(userId: string): Promise<UserPreferences | undefined>;
  /**
   * Owner is a dedicated required field — server-derived, never from a
   * client payload (Task #533, same rule as createChatConversation). The
   * upsert is keyed by that owner, so ownership cannot be reassigned here.
   */
  upsertUserPreferences(preferences: InsertUserPreferences & { userId: string | null }): Promise<UserPreferences>;
  updateCustomTerminology(userId: string, terminology: Record<string, string>): Promise<UserPreferences | undefined>;
  addRecentPage(userId: string, page: string): Promise<UserPreferences | undefined>;

  getSmartAlerts(status?: string): Promise<SmartAlert[]>;
  getSmartAlertByJobId(jobId: string, alertType: string): Promise<SmartAlert | undefined>;
  createSmartAlert(alert: InsertSmartAlert): Promise<SmartAlert>;
  acknowledgeSmartAlert(id: string, acknowledgedBy: string): Promise<SmartAlert | undefined>;
  resolveSmartAlert(id: string): Promise<SmartAlert | undefined>;
  dismissSmartAlert(id: string): Promise<SmartAlert | undefined>;

  getChatWizards(userId?: string): Promise<ChatWizard[]>;
  getChatWizard(id: string): Promise<ChatWizard | undefined>;
  /**
   * Owner is a dedicated required field — server-derived, never from a
   * client payload (Task #533). Throws when a linked parent conversation
   * does not exist or belongs to a different user (cross-parent-insert
   * guard, mirroring createChatMessage).
   */
  createChatWizard(wizard: InsertChatWizard & { userId: string | null }): Promise<ChatWizard>;
  /**
   * Throws if `updates` carries `userId` — wizard ownership is immutable
   * (Task #533). When `opts.expectOwnerUserId` is supplied, throws unless
   * the persisted owner matches exactly (strict compare; `null` means
   * "expect ownerless"). Re-parenting to a conversation that does not exist
   * or belongs to a different user also throws.
   */
  updateChatWizard(id: string, updates: Partial<ChatWizard>, opts?: { expectOwnerUserId?: string | null }): Promise<ChatWizard | undefined>;

  /**
   * When `opts.audit` is supplied (admin cross-user support path), the
   * share insert and its audit-chain row are atomic — a failed append
   * rolls the capability back (Task #246).
   */
  createSharedConversation(
    shared: InsertSharedConversation,
    opts?: { audit?: (created: SharedConversation) => AuditWritePayload },
  ): Promise<SharedConversation>;
  getSharedConversation(token: string): Promise<SharedConversation | undefined>;
  getSharedConversationById(id: string): Promise<SharedConversation | undefined>;
  /** Every outstanding share row for one conversation (newest first). */
  getSharedConversationsForConversation(conversationId: string): Promise<SharedConversation[]>;
  /**
   * Revoke a share link. When `opts.audit` is supplied (admin moderation
   * path), the delete and its audit-chain row are atomic — a failed
   * append rolls the revocation back, and no chain row is written when
   * nothing was deleted (Task #532).
   */
  deleteSharedConversation(id: string, opts?: { audit?: AuditWritePayload }): Promise<void>;
  incrementSharedConversationAccess(id: string): Promise<void>;

  // Watch-folder ingest
  findWatchFolderIngestBySha(
    folderPath: string,
    sha256: string,
  ): Promise<import("@shared/schema").WatchFolderIngest | null>;
  recordWatchFolderIngest(
    input: import("@shared/schema").InsertWatchFolderIngest,
  ): Promise<import("@shared/schema").WatchFolderIngest>;
  claimWatchFolderIngestSlot(
    input: import("@shared/schema").InsertWatchFolderIngest,
  ): Promise<{
    ingest: import("@shared/schema").WatchFolderIngest;
    inserted: boolean;
  }>;
  attachJobToWatchFolderIngest(
    ingestId: string,
    jobId: string,
  ): Promise<import("@shared/schema").WatchFolderIngest | null>;
  listRecentWatchFolderIngests(
    limit?: number,
  ): Promise<import("@shared/schema").WatchFolderIngest[]>;

  // QVD source registry
  listQvdRegistry(): Promise<import("@shared/schema").QvdRegistryEntry[]>;
  getQvdRegistryEntry(
    id: string,
  ): Promise<import("@shared/schema").QvdRegistryEntry | undefined>;
  createQvdRegistryEntry(
    input: import("@shared/schema").InsertQvdRegistryEntry,
  ): Promise<import("@shared/schema").QvdRegistryEntry>;
  updateQvdRegistryEntry(
    id: string,
    updates: Partial<import("@shared/schema").InsertQvdRegistryEntry>,
  ): Promise<import("@shared/schema").QvdRegistryEntry | undefined>;
  /** Returns true only when this call actually deleted a row. */
  deleteQvdRegistryEntry(id: string): Promise<boolean>;
  recordRegistryProbeResults(
    results: Array<{
      id: string;
      status: string;
      message: string;
      durationMs: number;
      checkedAt: Date;
      /** Task #413: verification level; NULL/absent = unverified. */
      verification?: string | null;
    }>,
  ): Promise<void>;
  // Task #44: append-only per-row probe history. `retainPerEntry`
  // bounds rows-per-registry-id (default 30) so the table never grows
  // unboundedly even after years of nightly probes.
  appendRegistryProbeHistory(
    rows: Array<{
      registryId: string;
      status: string;
      message: string;
      durationMs: number;
      checkedAt: Date;
      /** Task #413: verification level; NULL/absent = unverified. */
      verification?: string | null;
    }>,
    retainPerEntry?: number,
  ): Promise<void>;
  listRegistryProbeHistory(
    registryId: string,
    limit?: number,
  ): Promise<import("@shared/schema").QvdRegistryProbeHistoryEntry[]>;
  // Task #48: fleet-wide health trend over the last `days` days, bucketed
  // every `bucketHours` hours (defaults: 30 days × 24h buckets). Empty
  // buckets are not returned; the UI fills gaps.
  getRegistryHealthTrend(opts?: {
    days?: number;
    bucketHours?: number;
  }): Promise<
    Array<{
      bucketStart: Date;
      ok: number;
      /** Task #413: ok split by verification (signedIn + reachableOnly === ok). */
      signedIn: number;
      reachableOnly: number;
      unreachable: number;
      table_missing: number;
      error: number;
      not_supported: number;
      total: number;
    }>
  >;
  bulkUpsertQvdRegistry(args: {
    create: Array<
      import("@shared/schema").InsertQvdRegistryEntry & { rowNumber?: number }
    >;
    update: Array<{
      id: string;
      payload: Partial<import("@shared/schema").InsertQvdRegistryEntry>;
      rowNumber?: number;
    }>;
    createdBy?: string | null;
  }): Promise<{ created: number; updated: number }>;

  // QVD registry auto-suggestions (Task #27)
  listQvdRegistrySuggestions(
    status?: import("@shared/schema").SuggestionStatus,
  ): Promise<import("@shared/schema").QvdRegistrySuggestion[]>;
  getQvdRegistrySuggestion(
    id: string,
  ): Promise<import("@shared/schema").QvdRegistrySuggestion | undefined>;
  bulkInsertQvdRegistrySuggestions(
    candidates: import("@shared/schema").InsertQvdRegistrySuggestion[],
  ): Promise<import("@shared/schema").QvdRegistrySuggestion[]>;
  markQvdRegistrySuggestion(
    id: string,
    status: "accepted" | "dismissed",
    reviewedBy: string | null,
  ): Promise<import("@shared/schema").QvdRegistrySuggestion | undefined>;
  acceptQvdRegistrySuggestion(args: {
    suggestionId: string;
    payload: {
      filenamePattern: string;
      upstreamKind: import("@shared/schema").QvdUpstreamKind;
      upstreamConfig: import("@shared/schema").QvdUpstreamConfig;
      notes?: string | null;
      createdBy?: string | null;
    };
    reviewedBy: string | null;
  }): Promise<
    | {
        suggestion: import("@shared/schema").QvdRegistrySuggestion;
        entryId: string;
        alreadyExisted?: true;
        patternConflict?: true;
      }
    | null
  >;

  // QVD registry rebind suggestions (Task #58)
  listRebindSuggestions(
    status?: import("@shared/schema").SuggestionStatus,
  ): Promise<import("@shared/schema").QvdRegistryRebindSuggestion[]>;
  listRebindSuggestionsForRegistry(
    registryId: string,
    status?: import("@shared/schema").SuggestionStatus,
  ): Promise<import("@shared/schema").QvdRegistryRebindSuggestion[]>;
  getRebindSuggestion(
    id: string,
  ): Promise<import("@shared/schema").QvdRegistryRebindSuggestion | undefined>;
  bulkInsertRebindSuggestions(
    candidates: import("@shared/schema").InsertQvdRegistryRebindSuggestion[],
  ): Promise<import("@shared/schema").QvdRegistryRebindSuggestion[]>;
  markRebindSuggestion(
    id: string,
    status: "accepted" | "dismissed",
    reviewedBy: string | null,
  ): Promise<import("@shared/schema").QvdRegistryRebindSuggestion | undefined>;
  dismissPendingRebindSuggestionsForRegistry(
    registryId: string,
    reviewedBy: string | null,
  ): Promise<number>;

  // AI-suggested DAX (Task #55)
  listAiDaxSuggestionsForJob(
    jobId: string,
  ): Promise<import("@shared/schema").AiDaxSuggestion[]>;
  getAiDaxSuggestion(
    id: string,
  ): Promise<import("@shared/schema").AiDaxSuggestion | undefined>;
  bulkInsertAiDaxSuggestions(
    candidates: import("@shared/schema").InsertAiDaxSuggestion[],
  ): Promise<import("@shared/schema").AiDaxSuggestion[]>;
  decideAiDaxSuggestion(args: {
    id: string;
    status: "accepted" | "rejected";
    decidedBy: string | null;
  }): Promise<import("@shared/schema").AiDaxSuggestion | undefined>;

  // Task #61 — Windows PBIX postprocess sidecar
  enqueuePbixPostprocessJob(
    input: import("@shared/schema").InsertPbixPostprocessJob,
  ): Promise<import("@shared/schema").PbixPostprocessJob>;
  getPbixPostprocessJob(
    id: string,
  ): Promise<import("@shared/schema").PbixPostprocessJob | undefined>;
  getPbixPostprocessJobByConversionId(
    jobId: string,
  ): Promise<import("@shared/schema").PbixPostprocessJob | undefined>;
  claimNextPendingPbixPostprocessJob(
    workerId: string,
  ): Promise<import("@shared/schema").PbixPostprocessJob | undefined>;
  recordPbixPostprocessResult(args: {
    id: string;
    workerId: string;
    status: import("@shared/schema").PbixPostprocessStatus;
    errorMessage?: string | null;
    validatedPbixPath?: string | null;
    postprocessLog?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<import("@shared/schema").PbixPostprocessJob | undefined>;
  recordPbixPostprocessValidatedPath(args: {
    id: string;
    workerId: string;
    validatedPbixPath: string;
  }): Promise<import("@shared/schema").PbixPostprocessJob | undefined>;

  // Task #62 — Visual fidelity smoke test
  upsertVisualBaseline(input: {
    jobId: string;
    sheetId: string;
    sheetName: string;
    imageObjectKey: string;
    width: number | null;
    height: number | null;
    source: import("@shared/schema").VisualBaselineSource;
  }): Promise<import("@shared/schema").VisualBaseline>;
  listVisualBaselinesForJob(
    jobId: string,
  ): Promise<import("@shared/schema").VisualBaseline[]>;
  deleteVisualBaseline(jobId: string, sheetId: string): Promise<boolean>;
  enqueueVisualFidelityJob(
    input: import("@shared/schema").InsertVisualFidelityJob,
  ): Promise<import("@shared/schema").VisualFidelityJob>;
  getVisualFidelityJob(
    id: string,
  ): Promise<import("@shared/schema").VisualFidelityJob | undefined>;
  getVisualFidelityJobByConversionId(
    jobId: string,
  ): Promise<import("@shared/schema").VisualFidelityJob | undefined>;
  claimNextPendingVisualFidelityJob(
    workerId: string,
  ): Promise<import("@shared/schema").VisualFidelityJob | undefined>;
  recordVisualFidelityPage(args: {
    fidelityJobId: string;
    workerId: string;
    pageName: string;
    matchedSheetId: string | null;
    renderObjectKey: string | null;
    baselineObjectKey: string | null;
    heatmapObjectKey: string | null;
    ssimScore: number | null;
    pixelDiffScore: number | null;
    combinedScore: number | null;
    requiresReview: boolean;
    diffStatus: import("@shared/schema").VisualFidelityPageStatus;
    errorMessage: string | null;
    width: number | null;
    height: number | null;
  }): Promise<import("@shared/schema").VisualFidelityPage | undefined>;
  recordVisualFidelityResult(args: {
    id: string;
    workerId: string;
    status: import("@shared/schema").VisualFidelityStatus;
    errorMessage?: string | null;
    renderLog?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<import("@shared/schema").VisualFidelityJob | undefined>;
  listVisualFidelityPagesForJob(
    jobId: string,
  ): Promise<import("@shared/schema").VisualFidelityPage[]>;

  // Task #106 — per-measure data-sample fidelity comparator.
  insertMeasureFidelitySamples(
    samples: import("@shared/schema").InsertMeasureFidelitySample[],
  ): Promise<number>;
  listMeasureFidelitySamplesForJob(
    jobId: string,
  ): Promise<import("@shared/schema").MeasureFidelitySample[]>;
  getMeasureFidelityAggregate(
    jobId: string,
  ): Promise<import("@shared/schema").MeasureFidelityAggregate>;
  getLatestMeasureFidelityAggregate(): Promise<{
    jobId: string;
    capturedAt: Date;
    aggregate: import("@shared/schema").MeasureFidelityAggregate;
  } | null>;
  deleteMeasureFidelitySamplesForJob(jobId: string): Promise<number>;

  // Task #400 — QVD supply-chain rollup (read-only).
  getQvdRefRollup(): Promise<import("./qvdSupplyChain").QvdRefRollupRow[]>;
  getQvdSupplyChainDetails(basenameLowers: string[]): Promise<{
    producers: import("./qvdSupplyChain").QvdSupplyChainProducerRow[];
    consumers: import("./qvdSupplyChain").QvdSupplyChainConsumerRow[];
  }>;

  // Task #412 — QVD name-collision signals + per-file dismissals.
  listQvdCollisionSignals(): Promise<import("./qvdCollisions").QvdCollisionSignalRow[]>;
  listQvdCollisionDismissals(): Promise<
    import("./qvdCollisions").QvdCollisionDismissalRow[]
  >;
  upsertQvdCollisionDismissal(input: {
    basenameLower: string;
    signature: string;
    dismissedBy: string | null;
    note: string | null;
  }): Promise<void>;
  deleteQvdCollisionDismissal(basenameLower: string): Promise<boolean>;

  // Task #449 — confirmed QVD inventories for variable/loop scripts.
  getQvdInventoryReview(
    jobId: string,
  ): Promise<import("./qvdInventoryReviews").QvdInventoryReviewRow | undefined>;
  listQvdInventoryReviewFacts(
    jobIds: readonly string[],
  ): Promise<import("./qvdInventoryReviews").QvdInventoryReviewFacts[]>;
  saveQvdInventoryReview(input: {
    jobId: string;
    expectedScriptSha256: string;
    addedRefs: readonly import("../services/qvdInventoryStatus").QvdManualRef[];
    note: string | null;
    confirmedBy: string | null;
  }): Promise<import("./qvdInventoryReviews").SaveQvdInventoryReviewResult>;
  deleteQvdInventoryReview(jobId: string): Promise<boolean>;
  listJobsWithUnconfirmedQvdInventory(): Promise<
    Array<{ id: string; name: string | null }>
  >;

  // Task #64 — registry-driven re-queue. Task #417: dir/fingerprint pins
  // narrow the scan — a job whose evidence contradicts the entry's pins is
  // not affected by it.
  findJobsAffectedByRegistryEntry(
    entry: Pick<import("@shared/schema").QvdRegistryEntry, "filenamePattern"> & {
      sourceDirPath?: string | null;
      contentSha256?: string | null;
    },
  ): Promise<import("./jobsRequeue").AffectedJob[]>;
  // Task #388 — producer-aware guidance: which completed jobs STORE a QVD.
  findJobsStoringQvds(
    basenames: string[],
    opts?: { excludeJobId?: string | null },
  ): Promise<
    Array<{
      basename: string;
      jobId: string;
      jobName: string;
      loadScript: string | null;
      completedAt: Date | null;
    }>
  >;
  requeueJobsForRegistryEntry(opts: {
    jobIds: string[];
    priority?: import("@shared/schema").Priority;
  }): Promise<import("./jobsRequeue").RequeueResult>;
  countRecentConversionRequeues(opts: {
    username: string | null;
    windowMinutes?: number;
  }): Promise<number>;
}
