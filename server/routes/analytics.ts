import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import {
  analyzeCircularReferences,
  analyzeSyntheticKeys,
  convertSetAnalysisToDax,
  convertVariable,
  convertVariableBatch,
  flattenPrecedingLoads,
  convertEtlScript,
  convertMappingExpression,
  generateCalendar,
  parseBinaryLoadScript,
  recommendAlternateStateMigration,
  buildCalculationGroups,
  analyzeQvdOptimization,
  extractQvdSchemas,
  planQvdParquetConversion,
  convertNPrintingTemplate,
  mapExtensionsToPowerBi,
  translateQmcScheduler,
  convertGeoAnalytics,
  translateQmcSecurityRules,
  mapSensitivityLabels,
  analyzeQlikViewScript,
  suggestWorkspaceLayout,
  buildRollbackPlan,
  scoreReadinessAssessment,
  generateMigrationTimeline,
  validateCicdTemplate,
  decideDataflowStrategy,
  analyzeCompositeModel,
  mapDirectDiscoveryMigration,
  analyzeExtensionInventory,
  buildDeploymentPlan,
  computeSlaSummary,
  convertQlikAlerts,
  summarizeParallelRun,
  analyzeTrainingProgress,
  decideDataflowDatasetStrategy,
  analyzeEndorsementStrategy,
  convertQlikKpisToGoals,
  analyzeAssociativeModel,
  convertBookmarksAndStories,
  analyzeDbtLineage,
  analyzeChangeRequests,
  analyzePaginatedReportsMigration,
  analyzeRollbackPlan,
  analyzePowerBIDeployment,
  recommendEmbeddedSku,
  analyzeQlikImportPlan,
  answerMigrationQuestion,
  validateDataActivatorConfig,
  analyzeMobileReadiness,
} from "../services/scriptAnalyzer";
import { requireAuth } from "../middleware/auth";

const etlSchema = z.object({
  script: z.string().min(1).max(200_000),
  targetDialect: z.string().min(1).max(50).default("postgresql"),
});

const mappingSchema = z.object({
  expression: z.string().min(1).max(20_000),
});

const calendarConfigSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  includeIsoWeek: z.boolean(),
  includeQuarter: z.boolean(),
  includeFiscalFields: z.boolean(),
  includeWeekday: z.boolean(),
  weekStartsOn: z.enum(["sunday", "monday"]),
  outputFormat: z.enum(["dax", "powerquery", "calendarauto"]),
});

const calendarSchema = z.object({
  config: calendarConfigSchema,
  qlikScript: z.string().max(200_000).optional(),
});

const binaryLoadSchema = z.object({
  script: z.string().min(1).max(200_000),
});

const altStateDefSchema = z.object({
  id: z.string().min(1).max(100),
  stateName: z.string().min(1).max(200),
  associatedObjects: z.string().max(2000).default(""),
  expressions: z.string().max(20_000).default(""),
  purpose: z.string().max(2000).default(""),
  useCase: z.enum(["period_comparison", "scenario_analysis", "independent_filtering", "custom"]),
});

const altStateRecommendSchema = z.object({
  stateDefinitions: z.array(altStateDefSchema).min(1).max(50),
});

const calcItemSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  ordinal: z.number().int().min(0).max(1000),
  expression: z.string().min(1).max(20_000),
  description: z.string().max(2000).default(""),
  enabled: z.boolean(),
});

const calcGroupSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(""),
  precedence: z.number().int().min(0).max(1000),
  items: z.array(calcItemSchema).min(1).max(50),
});

const calcGroupsBuildSchema = z.object({
  groups: z.array(calcGroupSchema).min(1).max(20),
});

const qvdOptimizationSchema = z.object({
  script: z.string().min(1).max(200_000),
});

const qvdSchemaExtractSchema = z.object({
  xml: z.string().min(1).max(500_000),
});

const qvdParquetFileSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(500),
  sizeBytes: z.number().int().min(0).max(10 ** 13),
  rows: z.number().int().min(0).max(10 ** 11),
  columns: z.number().int().min(0).max(10_000),
});

const nprintingConvertSchema = z.object({
  templateName: z.string().min(1).max(200),
  reportType: z.enum(["Excel", "Word", "PowerPoint", "PixelPerfect", "HTML", ""]).default(""),
  features: z.array(z.string().min(1).max(200)).min(1).max(100),
});

const extensionMapSchema = z.object({
  extensionNames: z.array(z.string().min(1).max(200)).min(1).max(200),
});

const geoAnalyticsConvertSchema = z.object({
  sourceFormat: z.enum(["wkt", "geojson", "latlong"]),
  inputData: z.string().min(1).max(500_000),
  layerType: z.string().min(1).max(100).optional(),
});

const qmcSecurityRuleSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(200),
  category: z.enum(["stream", "hub", "custom_property", "license", "content_library", "data_connection", "load_balancing"]),
  resourceFilter: z.string().min(1).max(500),
  conditions: z.array(z.object({
    userAttribute: z.string().max(200).optional(),
    group: z.string().max(200).optional(),
    customProperty: z.string().max(200).optional(),
    value: z.string().max(500).optional(),
  })).max(50),
  actions: z.array(z.enum(["read", "create", "update", "delete", "export", "publish", "change_owner", "change_role"])).max(20),
  status: z.enum(["enabled", "disabled"]).optional(),
  description: z.string().max(2000).optional(),
});

const qmcSecurityRulesTranslateSchema = z.object({
  rules: z.array(qmcSecurityRuleSchema).min(1).max(500),
});

const sensitivityLabelsMapSchema = z.object({
  sectionAccessRows: z.array(z.string().min(1).max(500)).min(1).max(500),
  industry: z.enum(["healthcare", "finance", "general"]).optional(),
});

const qmcSchedulerTranslateSchema = z.object({
  cron: z.string().min(1).max(200),
  sourceTimezone: z.string().min(1).max(100).optional(),
  targetTimezone: z.string().min(1).max(100).optional(),
  triggerType: z.enum(["reload", "external", "usersync"]).optional(),
});

const qvdParquetPlanSchema = z.object({
  files: z.array(qvdParquetFileSchema).min(1).max(500),
  config: z.object({
    outputFormat: z.enum(["parquet", "delta", "csv"]),
    compression: z.enum(["snappy", "gzip", "zstd", "none"]),
    partitionBy: z.array(z.string().min(1).max(200)).max(10).default([]),
    destination: z.enum(["local", "azure", "aws", "fabric"]),
  }),
});

const scriptSchema = z.object({
  script: z.string().min(1, "Script is required").max(200_000, "Script is too large"),
});

const setAnalysisSchema = z.object({
  expression: z.string().min(1, "Expression is required").max(20_000, "Expression is too large"),
});

const variableInputSchema = z.object({
  name: z.string().min(1).max(200),
  definition: z.string().min(1).max(20_000),
  type: z.string().max(100).default(""),
  usagePattern: z.string().max(500).default(""),
});

const variableConversionSchema = z.object({
  mode: z.enum(["single", "batch"]),
  variable: variableInputSchema.optional(),
  batch: z.string().min(1).max(200_000).optional(),
}).refine(
  (data) => (data.mode === "single" ? !!data.variable : !!data.batch),
  { message: "Provide `variable` for single mode or `batch` for batch mode" },
);

export function registerAnalyticsRoutes(app: Express): void {
  app.get(
    "/api/analytics/duplicate-groups",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const report = await storage.getDuplicateGroups();
      res.json(report);
    }),
  );

  app.get(
    "/api/analytics/data-quality",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const report = await storage.getDataQualityReport();
      res.json(report);
    }),
  );

  app.get(
    "/api/analytics/change-impact",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const report = await storage.getChangeImpact();
      res.json(report);
    }),
  );

  app.post(
    "/api/analytics/circular-references",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = scriptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeCircularReferences(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/synthetic-keys",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = scriptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeSyntheticKeys(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/set-analysis-conversion",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = setAnalysisSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertSetAnalysisToDax(parsed.data.expression));
    }),
  );

  app.post(
    "/api/analytics/variable-conversion",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = variableConversionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      if (parsed.data.mode === "single" && parsed.data.variable) {
        res.json({ results: [convertVariable(parsed.data.variable)], parsedCount: 1 });
        return;
      }
      if (parsed.data.mode === "batch" && parsed.data.batch) {
        res.json(convertVariableBatch(parsed.data.batch));
        return;
      }
      res.status(400).json({ error: "Invalid request" });
    }),
  );

  app.post(
    "/api/analytics/preceding-load-flatten",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = scriptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(flattenPrecedingLoads(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/etl-conversion",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = etlSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertEtlScript(parsed.data.script, parsed.data.targetDialect));
    }),
  );

  app.post(
    "/api/analytics/mapping-conversion",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = mappingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertMappingExpression(parsed.data.expression));
    }),
  );

  app.post(
    "/api/analytics/calendar-generation",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = calendarSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(generateCalendar(parsed.data.config, parsed.data.qlikScript));
    }),
  );

  app.post(
    "/api/analytics/binary-load-parse",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = binaryLoadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(parseBinaryLoadScript(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/alternate-states-recommend",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = altStateRecommendSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(recommendAlternateStateMigration(parsed.data.stateDefinitions));
    }),
  );

  app.post(
    "/api/analytics/calculation-groups-build",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = calcGroupsBuildSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(buildCalculationGroups(parsed.data.groups));
    }),
  );

  app.post(
    "/api/analytics/qvd-optimization-analyze",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qvdOptimizationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeQvdOptimization(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/qvd-schema-extract",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qvdSchemaExtractSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(extractQvdSchemas(parsed.data.xml));
    }),
  );

  app.post(
    "/api/analytics/qvd-parquet-plan",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qvdParquetPlanSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(planQvdParquetConversion(parsed.data.files, parsed.data.config));
    }),
  );

  app.post(
    "/api/analytics/nprinting-convert",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = nprintingConvertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(
        convertNPrintingTemplate(parsed.data.templateName, parsed.data.reportType, parsed.data.features),
      );
    }),
  );

  app.post(
    "/api/analytics/extension-map",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = extensionMapSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(mapExtensionsToPowerBi(parsed.data.extensionNames));
    }),
  );

  app.post(
    "/api/analytics/qmc-scheduler-translate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qmcSchedulerTranslateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(translateQmcScheduler(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/geoanalytics-convert",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = geoAnalyticsConvertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertGeoAnalytics(parsed.data.sourceFormat, parsed.data.inputData, parsed.data.layerType));
    }),
  );

  app.post(
    "/api/analytics/qmc-security-rules-translate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qmcSecurityRulesTranslateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(translateQmcSecurityRules(parsed.data.rules));
    }),
  );

  app.post(
    "/api/analytics/sensitivity-labels-map",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = sensitivityLabelsMapSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(mapSensitivityLabels(parsed.data.sectionAccessRows, parsed.data.industry));
    }),
  );
}

// ============================================================================
// Wave 9 schemas + routes
// ============================================================================

const qlikViewScriptAnalyzeSchema = z.object({
  script: z.string().min(1).max(200_000),
});

const workspaceSensitivityEnum = z.enum(["public", "internal", "confidential", "highly-confidential"]);
const workspaceComplexityEnum = z.enum(["low", "medium", "high"]);
const workspaceRefreshEnum = z.enum(["realtime", "hourly", "daily", "weekly"]);

const workspaceSuggestSchema = z.object({
  streams: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        name: z.string().min(1).max(200),
        department: z.string().max(200).optional(),
        userCount: z.number().int().min(0).max(1_000_000).optional(),
        securityRules: z.array(z.string().min(1).max(200)).max(50).optional(),
      }),
    )
    .min(1)
    .max(200),
  apps: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        name: z.string().min(1).max(200),
        streamId: z.string().min(1).max(200),
        dataSensitivity: workspaceSensitivityEnum.optional(),
        refreshFrequency: workspaceRefreshEnum.optional(),
        complexity: workspaceComplexityEnum.optional(),
        dependencies: z.array(z.string().min(1).max(200)).max(100).optional(),
        rlsRuleCount: z.number().int().min(0).max(1000).optional(),
      }),
    )
    .min(1)
    .max(2000),
});

const rollbackTriggerSchema = z.object({
  id: z.string().max(100).optional(),
  category: z.string().min(1).max(200),
  trigger: z.string().min(1).max(500),
  severity: z.enum(["critical", "major", "minor"]),
  threshold: z.string().min(1).max(200),
  autoRollback: z.boolean(),
});

const rollbackStepSchema = z.object({
  id: z.string().max(100).optional(),
  order: z.number().int().min(0).max(1000),
  phase: z.string().min(1).max(100),
  action: z.string().min(1).max(500),
  responsible: z.string().min(1).max(200),
  duration: z.string().min(1).max(100),
  dependencies: z.array(z.string().max(100)).max(50).optional(),
  verification: z.string().min(1).max(500),
});

const rollbackContactSchema = z.object({
  id: z.string().max(100).optional(),
  name: z.string().min(1).max(200),
  role: z.string().min(1).max(200),
  department: z.string().max(200).optional(),
  email: z.string().min(1).max(200),
  phone: z.string().max(100).optional(),
  notifyOn: z.array(z.string().max(200)).max(20).optional(),
});

const rollbackPlanBuildSchema = z.object({
  projectName: z.string().min(1).max(200),
  triggers: z.array(rollbackTriggerSchema).max(100).optional(),
  steps: z.array(rollbackStepSchema).max(200).optional(),
  contacts: z.array(rollbackContactSchema).max(100).optional(),
});

export function registerWave9Routes(app: Express): void {
  app.post(
    "/api/analytics/qlikview-script-analyze",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qlikViewScriptAnalyzeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeQlikViewScript(parsed.data.script));
    }),
  );

  app.post(
    "/api/analytics/workspace-suggest",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = workspaceSuggestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(suggestWorkspaceLayout(parsed.data.streams, parsed.data.apps));
    }),
  );

  app.post(
    "/api/analytics/rollback-plan-build",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = rollbackPlanBuildSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(
        buildRollbackPlan(
          parsed.data.projectName,
          parsed.data.triggers,
          parsed.data.steps,
          parsed.data.contacts,
        ),
      );
    }),
  );
}

// =============================================================================
// Wave 10 — Readiness Assessment / Timeline Generator / CI/CD Template
// =============================================================================

const readinessScoreSchema = z.object({
  answers: z.record(z.string().min(1).max(50), z.number().min(0).max(100)),
});

const timelineGenerateSchema = z.object({
  projectName: z.string().min(1).max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalApps: z.number().int().min(1).max(100_000),
  complexity: z.enum(["low", "medium", "high"]),
  teamSize: z.number().int().min(1).max(500),
  parallelStreams: z.number().int().min(1).max(20),
});

const cicdTemplateValidateSchema = z.object({
  platform: z.enum(["azure-devops", "github-actions", "gitlab-ci"]),
  pipelineType: z.enum(["dataset", "tabular-model", "report", "fabric-workspace"]),
  stages: z.array(z.enum(["build", "test", "deploy"])).max(3),
  workspaceName: z.string().max(200).default(""),
  environment: z.string().max(100).default(""),
  enablePreDeployScript: z.boolean(),
  enablePostDeployScript: z.boolean(),
  preDeployScript: z.string().max(20_000).optional(),
  postDeployScript: z.string().max(20_000).optional(),
});

export function registerWave10Routes(app: Express): void {
  app.post(
    "/api/analytics/readiness-score",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = readinessScoreSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(scoreReadinessAssessment(parsed.data.answers));
    }),
  );

  app.post(
    "/api/analytics/timeline-generate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = timelineGenerateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(generateMigrationTimeline(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/cicd-template-validate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = cicdTemplateValidateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(validateCicdTemplate(parsed.data));
    }),
  );
}

const dataflowDecisionSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

const compositeDataSourceSchema = z.object({
  tableName: z.string().min(1).max(200),
  sourceType: z.string().min(1).max(100),
  dataVolume: z.enum(["small", "medium", "large", "very_large", "massive"]),
  updateFrequency: z.enum(["static", "monthly", "weekly", "daily", "hourly", "real_time"]),
  queryComplexity: z.enum(["simple", "moderate", "complex", "very_complex"]),
  latencyRequirement: z.enum(["instant", "fast", "acceptable", "tolerant"]),
  freshnessRequirement: z.enum(["real_time", "hourly", "daily", "weekly", "monthly"]),
});

const compositeModelSchema = z.object({
  dataSources: z.array(compositeDataSourceSchema).min(1).max(200),
});

const legacyConnectionSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  type: z.enum(["Direct Discovery", "ODBC", "OLE DB"]),
  sourceSystem: z.string().min(1).max(100),
  status: z.enum(["active", "inactive", "deprecated"]),
  connectionString: z.string().max(2000).optional(),
});

const directDiscoveryMappingSchema = z.object({
  connections: z.array(legacyConnectionSchema).min(1).max(500),
});

export function registerWave11Routes(app: Express): void {
  app.post(
    "/api/analytics/dataflow-decision",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = dataflowDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(decideDataflowStrategy(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/composite-model",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = compositeModelSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeCompositeModel(parsed.data.dataSources));
    }),
  );

  app.post(
    "/api/analytics/direct-discovery-mapping",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = directDiscoveryMappingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(mapDirectDiscoveryMigration(parsed.data.connections));
    }),
  );
}

const extensionInputSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  category: z.enum(["visualization", "mashup", "widget", "sse", "security"]),
  usageCount: z.number().int().min(0).max(1_000_000),
  complexity: z.enum(["low", "medium", "high", "critical"]),
  replacementType: z.enum(["native", "appsource", "custom", "workaround"]),
  migrationEffort: z.number().min(0).max(10000),
});

const extensionInventorySchema = z.object({
  extensions: z.array(extensionInputSchema).min(0).max(2000),
});

const pipelineMappingSchema = z.object({
  qlikStreamName: z.string().min(1).max(200),
  devWorkspace: z.string().max(200),
  testWorkspace: z.string().max(200),
  prodWorkspace: z.string().max(200),
});

const pipelineStageSchema = z.object({
  name: z.string().min(1).max(200),
  environment: z.enum(["development", "test", "production"]),
  workspace: z.string().max(200),
  approvers: z.array(z.string().max(200)).max(50),
  autoApprove: z.boolean(),
  deploymentType: z.enum(["manual", "scheduled", "auto"]),
});

const pipelineApprovalSchema = z.object({
  stageName: z.string().min(1).max(200),
  approverRole: z.string().min(1).max(200),
  approverEmail: z.string().min(1).max(200),
});

const pipelineRuleSchema = z.object({
  name: z.string().min(1).max(200),
  triggerType: z.enum(["manual", "scheduled", "on-commit"]),
  rollbackEnabled: z.boolean(),
  rollbackTimeoutMinutes: z.number().int().min(0).max(1440),
});

const pipelineDataSourceSchema = z.object({
  sourceName: z.string().min(1).max(200),
  devConnection: z.string().max(500),
  testConnection: z.string().max(500),
  prodConnection: z.string().max(500),
  dataType: z.enum(["sql", "sharepoint", "api", "file", "dataverse"]),
});

const deploymentPlanSchema = z.object({
  workspaceMappings: z.array(pipelineMappingSchema).max(200),
  stages: z.array(pipelineStageSchema).max(50),
  approvalWorkflows: z.array(pipelineApprovalSchema).max(100),
  deploymentRules: z.array(pipelineRuleSchema).max(50),
  dataSources: z.array(pipelineDataSourceSchema).max(200),
});

const slaSummarySchema = z.object({
  slaMetrics: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(200),
    status: z.enum(["healthy", "warning", "critical"]),
  })).max(500),
  refreshSlas: z.array(z.object({
    id: z.string().min(1).max(100),
    datasetName: z.string().min(1).max(200),
    status: z.enum(["success", "warning", "failed"]),
    successRate: z.number().min(0).max(100),
  })).max(500),
  incidents: z.array(z.object({
    id: z.string().min(1).max(100),
    severity: z.enum(["critical", "high", "medium", "low"]),
    status: z.enum(["open", "investigating", "resolved", "closed"]),
    detectedAt: z.string().min(1).max(100),
    resolvedAt: z.string().max(100).nullable(),
  })).max(1000),
});

export function registerWave12Routes(app: Express): void {
  app.post(
    "/api/analytics/extension-inventory",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = extensionInventorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeExtensionInventory(parsed.data.extensions));
    }),
  );

  app.post(
    "/api/analytics/deployment-pipelines",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = deploymentPlanSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(buildDeploymentPlan(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/sla-summary",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = slaSummarySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(computeSlaSummary(parsed.data));
    }),
  );
}

const qlikAlertInputSchema = z.object({
  name: z.string().min(1).max(300),
  conditionExpression: z.string().min(1).max(2000),
  triggerMeasure: z.string().max(300),
  thresholdValue: z.string().max(200),
  recipients: z.string().max(2000),
  schedule: z.string().max(200),
});

const alertBatchSchema = z.object({
  alerts: z.array(qlikAlertInputSchema).min(0).max(500),
});

const parallelRunSchema = z.object({
  scenarios: z.array(z.object({
    id: z.string().min(1).max(100),
    status: z.enum(["active", "paused", "completed", "pending"]),
    progress: z.number().min(0).max(100),
  })).max(500),
  comparisons: z.array(z.object({
    id: z.string().min(1).max(100),
    status: z.enum(["match", "within_threshold", "exceeds_threshold"]),
    variancePercent: z.number(),
  })).max(5000),
  discrepancies: z.array(z.object({
    id: z.string().min(1).max(100),
    severity: z.enum(["critical", "high", "medium", "low"]),
    status: z.enum(["open", "investigating", "resolved", "wont_fix"]),
  })).max(2000),
  readiness: z.array(z.object({
    id: z.string().min(1).max(100),
    category: z.string().max(200),
    isComplete: z.boolean(),
  })).max(500),
  stakeholders: z.array(z.object({
    id: z.string().min(1).max(100),
    hasSigned: z.boolean(),
    decision: z.enum(["approve", "reject", "conditional"]).optional(),
  })).max(200),
});

const trainingProgressSchema = z.object({
  users: z.array(z.object({
    id: z.string().min(1).max(100),
    department: z.string().min(1).max(200),
    status: z.enum(["completed", "in-progress", "not-started", "overdue"]),
    progressPercent: z.number().min(0).max(100),
  })).max(10000),
  departments: z.array(z.object({
    department: z.string().min(1).max(200),
    totalUsers: z.number().int().min(0).max(1_000_000),
    completed: z.number().int().min(0).max(1_000_000),
    overdue: z.number().int().min(0).max(1_000_000),
    completionRate: z.number().min(0).max(100),
  })).max(500),
  certifications: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(300),
    usersAchieved: z.number().int().min(0).max(1_000_000),
    totalEligible: z.number().int().min(0).max(1_000_000),
  })).max(200),
});

export function registerWave13Routes(app: Express): void {
  app.post(
    "/api/analytics/alert-migration",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = alertBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertQlikAlerts(parsed.data.alerts));
    }),
  );

  app.post(
    "/api/analytics/parallel-run-summary",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = parallelRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(summarizeParallelRun(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/training-progress",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = trainingProgressSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeTrainingProgress(parsed.data));
    }),
  );
}

const ddDecisionSchema = z.object({
  answers: z.record(z.string().max(50), z.string().max(100)).refine((o) => Object.keys(o).length <= 50, { message: "Too many answers" }),
});

const endorsementSchema = z.object({
  mappings: z.array(z.object({
    id: z.string().min(1).max(100),
    qlikApp: z.string().min(1).max(300),
    endorsementLevel: z.enum(["certified", "promoted", "none"]),
    targetWorkspace: z.string().max(300),
  })).max(2000),
  criteria: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(300),
    required: z.boolean(),
  })).max(50),
  governanceMatrix: z.array(z.object({
    contentType: z.string().min(1).max(200),
    certified: z.boolean(),
    promoted: z.boolean(),
    requiresReview: z.boolean(),
    reviewFrequency: z.string().max(100),
  })).max(50),
  workflowSteps: z.array(z.object({
    id: z.string().min(1).max(100),
    role: z.string().min(1).max(200),
    action: z.string().min(1).max(300),
  })).max(50),
});

const goalsMetricsSchema = z.object({
  kpis: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(300),
    expression: z.string().min(1).max(2000),
    targetExpression: z.string().min(1).max(2000),
    statusCondition: z.string().max(2000),
    trendType: z.string().max(100),
  })).min(0).max(500),
});

export function registerWave14Routes(app: Express): void {
  app.post(
    "/api/analytics/dataflow-dataset-decision",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = ddDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(decideDataflowDatasetStrategy(parsed.data.answers));
    }),
  );

  app.post(
    "/api/analytics/endorsement-strategy",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = endorsementSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeEndorsementStrategy(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/goals-metrics-migrate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = goalsMetricsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertQlikKpisToGoals(parsed.data.kpis));
    }),
  );
}

const assocFieldSchema = z.object({
  name: z.string().min(1).max(200),
  isPrimaryKey: z.boolean().optional(),
  isForeignKey: z.boolean().optional(),
  referencesTable: z.string().max(200).optional(),
});
const assocSchema = z.object({
  tables: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
    fields: z.array(assocFieldSchema).max(200),
    recordCount: z.number().nonnegative().optional(),
  })).max(500),
});

const bookmarkStorySchema = z.object({
  bookmarks: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(300),
    selectionState: z.string().max(5000),
    layoutState: z.string().max(2000),
    associatedApp: z.string().max(300),
    type: z.enum(["personal", "shared"]),
  })).max(2000),
  stories: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(300),
    slides: z.number().int().nonnegative().max(500),
    narrativeText: z.string().max(5000),
    mediaContent: z.array(z.string().max(500)).max(100),
    associatedApp: z.string().max(300),
  })).max(500),
});

const dbtLineageSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
    type: z.enum(["source", "staging", "intermediate", "mart", "exposure"]),
    schema: z.string().max(200),
    materialized: z.enum(["view", "table", "incremental", "ephemeral"]),
    columns: z.number().int().nonnegative().max(10000),
    tests: z.number().int().nonnegative().max(1000),
    testsPassing: z.number().int().nonnegative().max(1000),
    upstream: z.array(z.string().max(200)).max(200),
    downstream: z.array(z.string().max(200)).max(200),
    tags: z.array(z.string().max(100)).max(50),
  })).max(5000),
});

export function registerWave15Routes(app: Express): void {
  app.post(
    "/api/analytics/associative-model",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = assocSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeAssociativeModel(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/bookmark-story-migrate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = bookmarkStorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(convertBookmarksAndStories(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/dbt-lineage",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = dbtLineageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      res.json(analyzeDbtLineage(parsed.data));
    }),
  );
}

const changeRequestSchema = z.object({
  requests: z.array(z.object({
    id: z.string().min(1).max(100),
    title: z.string().min(1).max(500),
    type: z.enum(["technical", "process", "organizational", "infrastructure"]),
    priority: z.enum(["critical", "high", "medium", "low"]),
    status: z.enum(["draft", "submitted", "review", "approved", "implemented"]),
    impact: z.enum(["high", "medium", "low"]),
    department: z.string().min(1).max(200),
    createdAt: z.string().max(50),
    updatedAt: z.string().max(50),
  })).max(2000),
  departmentImpacts: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    userCount: z.number().int().nonnegative().max(1_000_000),
    impactLevel: z.enum(["high", "medium", "low"]),
    riskLevel: z.enum(["high", "medium", "low"]),
    trainingNeeds: z.array(z.string().max(200)).max(50),
  })).max(200).optional(),
  approvalSteps: z.array(z.object({
    id: z.string().max(100),
    requestId: z.string().max(100),
    approver: z.string().max(200),
    role: z.string().max(200),
    status: z.enum(["pending", "approved", "rejected"]),
    timestamp: z.string().max(50),
  })).max(5000).optional(),
  asOf: z.string().max(50).optional(),
});

const paginatedReportsSchema = z.object({
  reports: z.array(z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(300),
    dataSourceType: z.enum(["SQL Server", "Azure SQL", "Power BI Dataset", "Oracle", "PostgreSQL"]),
    status: z.enum(["Active", "Paused", "Failed", "Pending Migration"]),
    migrationStatus: z.enum(["Not Started", "In Progress", "Completed", "N/A"]),
  })).max(5000),
  checkedItems: z.record(z.string(), z.boolean()).optional(),
  totalChecklistItems: z.number().int().nonnegative().max(100).optional(),
});

const rollbackPlanSchema = z.object({
  steps: z.array(z.object({
    id: z.string().min(1).max(100),
    order: z.number().int().nonnegative().max(1000),
    phase: z.string().min(1).max(100),
    responsible: z.string().max(200),
    estimatedTime: z.string().min(1).max(50),
    dependencies: z.array(z.string().max(100)).max(50),
    completed: z.boolean(),
  })).max(500),
  triggers: z.array(z.object({
    id: z.string().max(100),
    category: z.string().max(200),
    severity: z.enum(["critical", "major", "minor"]),
  })).max(200).optional(),
  drills: z.array(z.object({
    id: z.string().max(100),
    scheduledDate: z.string().max(50),
    status: z.enum(["scheduled", "completed", "cancelled"]),
  })).max(200).optional(),
  testLogs: z.array(z.object({
    id: z.string().max(100),
    result: z.enum(["passed", "failed", "partial"]),
  })).max(500).optional(),
  issues: z.array(z.object({
    id: z.string().max(100),
    severity: z.enum(["critical", "major", "minor"]),
    status: z.enum(["open", "in-progress", "resolved"]),
  })).max(500).optional(),
  asOf: z.string().max(50).optional(),
});

export function registerWave16Routes(app: Express): void {
  app.post(
    "/api/analytics/change-management",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = changeRequestSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzeChangeRequests(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/paginated-reports",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = paginatedReportsSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzePaginatedReportsMigration(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/rollback-governance",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = rollbackPlanSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzeRollbackPlan(parsed.data));
    }),
  );
}

const pbiDeploymentSchema = z.object({
  workspaces: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    capacityType: z.enum(["shared", "premium", "fabric"]),
    dashboardCount: z.number().int().min(0).max(10000),
    memberCount: z.number().int().min(0).max(100000),
  })).max(500),
  jobs: z.array(z.object({
    id: z.string().max(100),
    reportName: z.string().max(300),
    targetWorkspace: z.string().max(200),
    status: z.enum(["pending", "deploying", "deployed", "failed"]),
    progress: z.number().min(0).max(100),
    errorMessage: z.string().max(2000).nullable().optional(),
  })).max(2000),
});

const embeddedSchema = z.object({
  concurrentUsers: z.number().int().min(1).max(100000),
  reportsRendered: z.number().int().min(0).max(10_000_000),
  avgRenderTimeSec: z.number().min(0).max(120),
  peakHoursPerDay: z.number().min(0).max(24),
  autoPauseEnabled: z.boolean(),
  autoPauseHours: z.number().min(0).max(24),
  isExternalUsers: z.boolean(),
  multiTenant: z.boolean(),
  skus: z.array(z.object({
    sku: z.string().max(20),
    type: z.enum(["A-SKU", "EM-SKU"]),
    vCores: z.number().int().min(1).max(256),
    costPerHour: z.number().min(0).max(10000),
    costPerMonth: z.number().min(0).max(1_000_000),
    maxConcurrentUsers: z.number().int().min(1).max(100000),
    autoPause: z.boolean(),
  })).min(1).max(50),
});

const qlikImportSchema = z.object({
  apps: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(300),
    spaceName: z.string().max(200),
    size: z.string().max(50),
    sheets: z.number().int().min(0).max(10000),
    measures: z.number().int().min(0).max(100000),
    dimensions: z.number().int().min(0).max(100000),
    expressions: z.number().int().min(0).max(1_000_000),
    lastReloadTime: z.string().max(50),
  })).max(2000),
  asOf: z.string().max(50).optional(),
});

export function registerWave17Routes(app: Express): void {
  app.post(
    "/api/analytics/pbi-deployment",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = pbiDeploymentSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzePowerBIDeployment(parsed.data.workspaces, parsed.data.jobs));
    }),
  );

  app.post(
    "/api/analytics/pbi-embedded",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = embeddedSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(recommendEmbeddedSku(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/qlik-api-import",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qlikImportSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzeQlikImportPlan(parsed.data.apps, parsed.data.asOf));
    }),
  );
}

const aiAssistantSchema = z.object({
  question: z.string().min(1).max(2000),
  context: z.string().max(5000).optional(),
});

const dataActivatorSchema = z.object({
  objects: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    eventSource: z.string().max(200),
    properties: z.array(z.object({
      id: z.string().max(100), name: z.string().max(200), type: z.string().max(50), source: z.string().max(200),
    })).max(100),
    stateTracking: z.boolean(),
  })).max(200),
  triggers: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    objectId: z.string().max(100),
    conditionType: z.string().max(50),
    condition: z.string().max(500),
    threshold: z.string().max(200),
    actionType: z.string().max(50),
    recipients: z.string().max(2000),
    enabled: z.boolean(),
    escalationEnabled: z.boolean(),
    escalationMinutes: z.number().min(0).max(10000),
  })).max(500),
  connections: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    type: z.string().max(50),
    status: z.enum(["connected", "disconnected", "pending"]),
  })).max(100),
});

const mobilePreviewSchema = z.object({
  dashboards: z.array(z.object({
    id: z.string().max(100),
    name: z.string().max(200),
    issues: z.array(z.object({ severity: z.enum(["error", "warning", "info"]) })).max(200),
    touchAreas: z.array(z.object({ size: z.enum(["adequate", "small", "too-small"]) })).max(500),
    textAnalysis: z.object({
      smallTextCount: z.number().int().min(0).max(10000),
      goodTextCount: z.number().int().min(0).max(10000),
    }),
    performance: z.object({
      loadTime: z.number().min(0).max(120),
      interactiveTime: z.number().min(0).max(120),
    }),
  })).max(500),
});

export function registerWave18Routes(app: Express): void {
  app.post(
    "/api/analytics/ai-assistant",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = aiAssistantSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(answerMigrationQuestion(parsed.data));
    }),
  );

  app.post(
    "/api/analytics/data-activator",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = dataActivatorSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(validateDataActivatorConfig(parsed.data.objects, parsed.data.triggers, parsed.data.connections));
    }),
  );

  app.post(
    "/api/analytics/mobile-preview",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = mobilePreviewSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return; }
      res.json(analyzeMobileReadiness(parsed.data.dashboards));
    }),
  );
}
