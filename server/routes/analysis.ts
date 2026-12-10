import type { Express, NextFunction, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { requireScope, scopeFromRequest } from "../middleware/scope";
import { validate } from "../middleware/validate";
import { auditedGovernanceMutation } from "./governanceAudit";
import { getClientInfo } from "./clientInfo";
import { evaluateValidationRule } from "../services/validationEvaluator";
import { parseSectionAccessScript } from "../services/sectionAccessParser";
import {
  analyzeScript,
  computeParseCompleteness,
  convertSingleStatement,
} from "../services/scriptConverter";
import { z } from "zod";
import type { SectionAccessRule } from "@shared/schema";
import {
  insertValidationRuleSchema,
  insertSectionAccessRuleSchema,
  insertRlsMappingSchema,
  insertLoadScriptSchema,
  insertRegressionTestSchema,
  insertTestScheduleSchema,
  insertVisualMappingSchema,
  insertThemeDefinitionSchema,
  insertModelAnalysisSchema,
  insertOptimizationRecommendationSchema,
  insertDataLineageSchema,
} from "@shared/schema";

export function registerAnalysisRoutes(app: Express): void {
  const resolveJob = async (jobId: string) => {
    if (!jobId) return null;
    const job = await storage.getConversionJob(jobId);
    if (!job) return null;
    return { id: job.id, department: job.department, dataClass: job.dataClass };
  };
  const resolveJobIdParam = async (req: Request) => {
    return resolveJob(String(req.params.jobId ?? ""));
  };
  const resolveBodyJob = async (req: Request) => {
    return resolveJob(req.body?.jobId ? String(req.body.jobId) : "");
  };
  const resolveAnalysisJob = async (analysisId: string) => {
    if (!analysisId) return null;
    const analysis = await storage.getModelAnalysisById(analysisId);
    if (!analysis?.jobId) return null;
    return resolveJob(analysis.jobId);
  };
  const resolveValidationRuleJob = async (id: string) => {
    const rule = await storage.getValidationRule(id);
    return resolveJob(rule?.jobId ?? "");
  };
  const resolveSectionAccessJob = async (id: string) => {
    const rule = await storage.getSectionAccessRule(id);
    return resolveJob(rule?.jobId ?? "");
  };
  const resolveRlsMappingJob = async (id: string) => {
    const mapping = await storage.getRlsMapping(id);
    return resolveJob(mapping?.jobId ?? "");
  };
  const resolveLoadScriptJob = async (id: string) => {
    const script = await storage.getLoadScript(id);
    return resolveJob(script?.jobId ?? "");
  };
  const resolveTransformationJob = async (id: string) => {
    const transformation = await storage.getScriptTransformation(id);
    if (!transformation) return null;
    return resolveLoadScriptJob(transformation.scriptId);
  };
  const resolveRegressionTestJob = async (id: string) => {
    const test = await storage.getRegressionTest(id);
    return resolveJob(test?.jobId ?? "");
  };
  const resolveTestScheduleJob = async (id: string) => {
    const schedule = await storage.getTestSchedule(id);
    return resolveJob(schedule?.jobId ?? "");
  };
  const bodyJobScope = requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveBodyJob,
  });
  const optionalBodyJobScope = (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (!req.body?.jobId) return next();
    return bodyJobScope(req, res, next);
  };

  app.get("/api/validation-rules", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const rules = await storage.getValidationRules(scopeFromRequest(req));
    res.json(rules);
  }));

  app.get("/api/validation-rules/job/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const rules = await storage.getValidationRulesByJob(String(req.params.jobId));
    res.json(rules);
  }));

  app.get("/api/validation-rules/:id", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveValidationRuleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const rule = await storage.getValidationRule(String(req.params.id));
    if (!rule) {
      return res.status(404).json({ error: "Validation rule not found" });
    }
    res.json(rule);
  }));

  app.post("/api/validation-rules", requireAuth, requireMinRole("analyst"), validate(insertValidationRuleSchema), bodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const rule = await auditedGovernanceMutation(
      req,
      (s) => s.createValidationRule(req.body),
      (rule) => ({
        action: "governance_record_created",
        recordType: "validation_rule",
        recordId: rule.id,
        jobId: rule.jobId,
      }),
    );
    res.status(201).json(rule);
  }));

  app.patch("/api/validation-rules/:id", requireAuth, requireMinRole("analyst"), validate(insertValidationRuleSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveValidationRuleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getValidationRule(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "Validation rule not found" });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "jobId") && req.body.jobId !== current.jobId) {
      return res.status(400).json({ error: "Validation rule job cannot be changed" });
    }
    const rule = await auditedGovernanceMutation(
      req,
      (s) => s.updateValidationRule(String(req.params.id), req.body),
      (rule) => rule ? ({
        action: "governance_record_updated",
        recordType: "validation_rule",
        recordId: rule.id,
        jobId: rule.jobId,
      }) : null,
    );
    if (!rule) {
      return res.status(404).json({ error: "Validation rule not found" });
    }
    res.json(rule);
  }));

  app.delete("/api/validation-rules/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveValidationRuleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteValidationRule(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "validation_rule",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Validation rule not found" });
    }
    res.status(204).send();
  }));

  app.post("/api/validation-rules/:id/run", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveValidationRuleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const rule = await storage.getValidationRule(String(req.params.id));
    if (!rule) {
      return res.status(404).json({ error: "Validation rule not found" });
    }
    
    // Honest, deterministic evaluation. VizShift does not auto-execute the
    // source Qlik + target Power BI queries yet, so a run compares measured
    // values supplied by the caller (or the rule's expectedValue baseline)
    // and returns `pending` when there is nothing to compare — it NEVER
    // fabricates a pass/fail. (Previously this used `Math.random() > 0.3`.)
    const started = Date.now();
    const body = (req.body ?? {}) as { sourceValue?: unknown; targetValue?: unknown };
    const evaluation = evaluateValidationRule(rule, {
      sourceValue: body.sourceValue as number | string | null | undefined,
      targetValue: body.targetValue as number | string | null | undefined,
    });
    const result = await auditedGovernanceMutation(
      req,
      (s) => s.createValidationResult({
        ruleId: rule.id,
        jobId: rule.jobId,
        status: evaluation.status,
        sourceValue: evaluation.sourceValue,
        targetValue: evaluation.targetValue,
        discrepancy: evaluation.discrepancy,
        discrepancyPercent: evaluation.discrepancyPercent,
        executionTimeMs: Date.now() - started,
        errorMessage: evaluation.errorMessage,
      }),
      (result) => ({
        action: "governance_record_created",
        recordType: "validation_run",
        recordId: result.id,
        jobId: rule.jobId,
        details: { ruleId: rule.id, status: evaluation.status },
      }),
    );

    res.json(result);
  }));

  app.get("/api/validation-results", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const results = await storage.getAllValidationResults(scopeFromRequest(req));
    res.json(results);
  }));

  app.get("/api/validation-results/:ruleId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveValidationRuleJob(String(req.params.ruleId)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const results = await storage.getValidationResults(String(req.params.ruleId));
    res.json(results);
  }));

  app.get("/api/section-access", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const rules = await storage.getSectionAccessRules(scopeFromRequest(req));
    res.json(rules);
  }));

  app.get("/api/section-access/job/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const rules = await storage.getSectionAccessRulesByJob(String(req.params.jobId));
    res.json(rules);
  }));

  app.post("/api/section-access", requireAuth, requireMinRole("analyst"), validate(insertSectionAccessRuleSchema), bodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const rule = await auditedGovernanceMutation(
      req,
      (s) => s.createSectionAccessRule(req.body),
      (rule) => ({
        action: "governance_record_created",
        recordType: "section_access_rule",
        recordId: rule.id,
        jobId: rule.jobId,
      }),
    );
    res.status(201).json(rule);
  }));

  app.post("/api/section-access/parse", requireAuth, requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const { script } = req.body;
    if (typeof script !== "string" || !script.trim()) {
      return res.status(400).json({ error: "Script text is required" });
    }

    // Parse the pasted Qlik script into real per-row Section Access rules, then
    // persist them so they appear in the rules table and can be used to
    // generate RLS mappings. Honesty policy: when nothing can be extracted we
    // report `parsed: false` with a specific reason instead of a fake success.
    const parsed = parseSectionAccessScript(script);

    const created = await auditedGovernanceMutation(
      req,
      async (s) => {
        const created: SectionAccessRule[] = [];
        for (const candidate of parsed.rules) {
          // Re-validate each rule against the canonical insert schema so the
          // persisted/returned shape always matches the SectionAccessRule model.
          const rule = insertSectionAccessRuleSchema.parse(candidate);
          created.push(await s.createSectionAccessRule(rule));
        }
        return created;
      },
      (created) => created.length > 0 ? ({
        action: "governance_record_created",
        recordType: "section_access_rule",
        recordId: null,
        details: {
          bulk: true,
          source: "parse",
          rulesCreated: created.length,
          recordIds: created.map((r) => r.id),
        },
      }) : null,
    );

    res.json({
      parsed: created.length > 0,
      rulesFound: created.length,
      rules: created,
      warnings: parsed.warnings,
      blockFound: parsed.blockFound,
      externalLoadsFound: parsed.externalLoadsFound,
      skippedRows: parsed.skippedRows,
    });
  }));

  app.delete("/api/section-access/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveSectionAccessJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteSectionAccessRule(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "section_access_rule",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Section access rule not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/rls-mappings", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const mappings = await storage.getRlsMappings(scopeFromRequest(req));
    res.json(mappings);
  }));

  app.get("/api/rls-mappings/job/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const mappings = await storage.getRlsMappingsByJob(String(req.params.jobId));
    res.json(mappings);
  }));

  app.post("/api/rls-mappings", requireAuth, requireMinRole("analyst"), validate(insertRlsMappingSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: async (req) => {
      const sectionAccessId = req.body?.sectionAccessId
        ? String(req.body.sectionAccessId)
        : "";
      if (!sectionAccessId) return resolveBodyJob(req);
      const rule = await storage.getSectionAccessRule(sectionAccessId);
      if (!rule?.jobId) return null;
      if (req.body?.jobId && req.body.jobId !== rule.jobId) return null;
      return resolveJob(rule.jobId);
    },
  }), asyncHandler(async (req: Request, res: Response) => {
    const mapping = await auditedGovernanceMutation(
      req,
      (s) => s.createRlsMapping(req.body),
      (mapping) => ({
        action: "governance_record_created",
        recordType: "rls_mapping",
        recordId: mapping.id,
        jobId: mapping.jobId,
      }),
    );
    res.status(201).json(mapping);
  }));

  app.post("/api/rls-mappings/generate/:sectionAccessId", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveSectionAccessJob(String(req.params.sectionAccessId)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const sectionAccess = await storage.getSectionAccessRule(String(req.params.sectionAccessId));
    if (!sectionAccess) {
      return res.status(404).json({ error: "Section access rule not found" });
    }

    // Task #60 — route through the pure translator so all five
    // edge-case branches (USER / GROUP / NTNAME / ADMIN /
    // REDUCTION multi-field / OMIT / inheritance) emit the same
    // DAX shape the worker stamps on the conversion report. The
    // route handler used to inline a 4-line LOOKUPVALUE pattern
    // that ignored NTNAME, ADMIN, multi-field reduction, and the
    // AD-domain config entirely.
    const { loadAdDomainConfig } = await import("../services/adDomainSettings");
    const { translateMany, detectedToRelationshipEdges } = await import(
      "../services/sectionAccessTranslator"
    );
    const adConfig = await loadAdDomainConfig();
    // Pull the worker-stamped relationship graph off the job's
    // conversion report so inheritance walks dim tables in the
    // single-rule path the same way the worker's bulk pass does.
    const job = sectionAccess.jobId
      ? await storage.getConversionJob(sectionAccess.jobId)
      : null;
    const report = (job?.conversionReport ?? null) as
      | {
          relationships?: { detected?: Parameters<typeof detectedToRelationshipEdges>[0] };
          qvdMetadata?: { tableName?: string };
        }
      | null;
    const edges = report?.relationships?.detected
      ? detectedToRelationshipEdges(report.relationships.detected)
      : [];
    const [result] = translateMany([sectionAccess], adConfig, {
      factTable: report?.qvdMetadata?.tableName || "SecurityTable",
      relationships: edges,
    });

    const mapping = await auditedGovernanceMutation(
      req,
      (s) => s.createRlsMapping({
        jobId: sectionAccess.jobId,
        sectionAccessId: sectionAccess.id,
        roleName: result.roleName,
        tableName: result.tableName,
        daxFilter: result.daxFilter,
        conversionStatus: result.conversionStatus,
        // Translator emits 0..1; rls_mappings.confidence_score is INT
        // 0..100 for backward compat with the Security Converter UI.
        confidenceScore: Math.round(result.confidenceScore * 100),
        warnings: result.warnings.length > 0 ? result.warnings : null,
        notes: result.sourceComment,
        userMapping:
          result.omittedColumns.length > 0
            ? { omittedColumns: result.omittedColumns, branch: result.branch }
            : { branch: result.branch },
      }),
      (mapping) => ({
        action: "governance_record_created",
        recordType: "rls_mapping",
        recordId: mapping.id,
        jobId: sectionAccess.jobId,
        details: { source: "generate", sectionAccessId: sectionAccess.id },
      }),
    );

    res.status(201).json(mapping);
  }));

  /**
   * Task #60 — bulk-generate RLS mappings for every Section Access
   * rule on a job. Returns the per-role result list so callers can
   * preview the translator output without re-fetching `rls_mappings`.
   */
  app.post("/api/rls-mappings/generate-job/:jobId", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const jobId = String(req.params.jobId);
    const rules = await storage.getSectionAccessRulesByJob(jobId);
    if (rules.length === 0) {
      return res.json({ generated: 0, results: [] });
    }
    const { loadAdDomainConfig } = await import("../services/adDomainSettings");
    const { translateMany, summarizeTranslations, detectedToRelationshipEdges } = await import(
      "../services/sectionAccessTranslator"
    );
    const adConfig = await loadAdDomainConfig();
    const job = await storage.getConversionJob(jobId);
    const report = (job?.conversionReport ?? null) as
      | {
          relationships?: { detected?: Parameters<typeof detectedToRelationshipEdges>[0] };
          qvdMetadata?: { tableName?: string };
        }
      | null;
    const factTable = report?.qvdMetadata?.tableName || "SecurityTable";
    // Bulk path uses the same worker-stamped relationship graph so
    // inheritance behavior matches the per-rule route.
    const edges = report?.relationships?.detected
      ? detectedToRelationshipEdges(report.relationships.detected)
      : [];
    const results = translateMany(rules, adConfig, { factTable, relationships: edges });
    const created = await auditedGovernanceMutation(
      req,
      async (s) => {
        const created = [];
        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          const r = results[i];
          const mapping = await s.createRlsMapping({
            jobId,
            sectionAccessId: rule.id,
            roleName: r.roleName,
            tableName: r.tableName,
            daxFilter: r.daxFilter,
            conversionStatus: r.conversionStatus,
            // 0..1 → 0..100 INT for rls_mappings (see per-rule comment).
            confidenceScore: Math.round(r.confidenceScore * 100),
            warnings: r.warnings.length > 0 ? r.warnings : null,
            notes: r.sourceComment,
            userMapping:
              r.omittedColumns.length > 0
                ? { omittedColumns: r.omittedColumns, branch: r.branch }
                : { branch: r.branch },
          });
          created.push(mapping);
        }
        return created;
      },
      (created) => created.length > 0 ? ({
        action: "governance_record_created",
        recordType: "rls_mapping",
        recordId: null,
        jobId,
        details: {
          bulk: true,
          source: "generate-job",
          mappingsCreated: created.length,
          recordIds: created.map((m) => m.id),
        },
      }) : null,
    );
    res.status(201).json({
      generated: created.length,
      results: created,
      summary: summarizeTranslations(results, adConfig),
    });
  }));

  app.patch("/api/rls-mappings/:id", requireAuth, requireMinRole("analyst"), validate(insertRlsMappingSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRlsMappingJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getRlsMapping(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "RLS mapping not found" });
    }
    if (
      (Object.prototype.hasOwnProperty.call(req.body, "jobId") && req.body.jobId !== current.jobId) ||
      (Object.prototype.hasOwnProperty.call(req.body, "sectionAccessId") &&
        req.body.sectionAccessId !== current.sectionAccessId)
    ) {
      return res.status(400).json({ error: "RLS mapping ownership cannot be changed" });
    }
    const mapping = await auditedGovernanceMutation(
      req,
      (s) => s.updateRlsMapping(String(req.params.id), req.body),
      (mapping) => mapping ? ({
        action: "governance_record_updated",
        recordType: "rls_mapping",
        recordId: mapping.id,
        jobId: mapping.jobId,
      }) : null,
    );
    if (!mapping) {
      return res.status(404).json({ error: "RLS mapping not found" });
    }
    res.json(mapping);
  }));

  app.delete("/api/rls-mappings/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRlsMappingJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteRlsMapping(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "rls_mapping",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "RLS mapping not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/load-scripts", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const scripts = await storage.getLoadScripts(scopeFromRequest(req));
    res.json(scripts);
  }));

  app.get("/api/load-scripts/job/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const scripts = await storage.getLoadScriptsByJob(String(req.params.jobId));
    res.json(scripts);
  }));

  app.get("/api/load-scripts/:id", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveLoadScriptJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const script = await storage.getLoadScript(String(req.params.id));
    if (!script) {
      return res.status(404).json({ error: "Load script not found" });
    }
    const transformations = await storage.getScriptTransformations(script.id);
    // Task #296 — parse-completeness caveats are response-only (recomputed
    // from the stored content, never persisted), so detector improvements
    // apply retroactively to previously-parsed scripts with no migration.
    const parseCompleteness = computeParseCompleteness(script.originalContent ?? "");
    res.json({ ...script, transformations, parseCompleteness });
  }));

  app.post("/api/load-scripts", requireAuth, requireMinRole("analyst"), validate(insertLoadScriptSchema), bodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const script = await auditedGovernanceMutation(
      req,
      (s) => s.createLoadScript(req.body),
      (script) => ({
        action: "governance_record_created",
        recordType: "load_script",
        recordId: script.id,
        jobId: script.jobId,
      }),
    );
    res.status(201).json(script);
  }));

  app.post("/api/load-scripts/parse", requireAuth, requireMinRole("analyst"), optionalBodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const parsed = z
      .object({
        name: z.string().min(1),
        scriptType: z.enum(["qvs", "qvw_script", "qvf_script", "inline"]),
        content: z.string().min(1),
        jobId: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: "name, scriptType and content are required" });
    }
    const { name, scriptType, content, jobId } = parsed.data;

    // Run the SAME real parser + Power Query emitter the batch pipeline uses.
    // Every transformation is fidelity-graded: "converted" is stamped ONLY
    // when the emitter reports real M (docs/honesty-policy.md).
    const analysis = analyzeScript(content);

    const { script, transformations } = await auditedGovernanceMutation(
      req,
      async (s) => {
        const script = await s.createLoadScript({
          jobId: jobId ?? null,
          name,
          scriptType,
          originalContent: content,
          tableCount: analysis.tableCount,
          variableCount: analysis.variableCount,
          includeCount: analysis.includeCount,
        });

        for (const t of analysis.transformations) {
          await s.createScriptTransformation({
            scriptId: script.id,
            transformationType: t.transformationType,
            tableName: t.tableName,
            originalCode: t.originalCode,
            powerQueryM: t.powerQueryM,
            conversionStatus: t.conversionStatus,
            confidenceScore: t.confidenceScore,
            lineNumber: t.lineNumber,
            notes: t.notes,
          });
        }

        const transformations = await s.getScriptTransformations(script.id);
        return { script, transformations };
      },
      ({ script, transformations }) => ({
        action: "governance_record_created",
        recordType: "load_script",
        recordId: script.id,
        jobId: script.jobId,
        details: { source: "parse", transformationsCreated: transformations.length },
      }),
    );

    res.status(201).json({
      ...script,
      transformations,
      // Task #296 — response-only parse-completeness caveats (see GET /:id).
      parseCompleteness: analysis.parseCompleteness,
    });
  }));

  app.delete("/api/load-scripts/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveLoadScriptJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteLoadScript(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "load_script",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Load script not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/transformations/:scriptId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveLoadScriptJob(String(req.params.scriptId)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const transformations = await storage.getScriptTransformations(String(req.params.scriptId));
    res.json(transformations);
  }));

  app.post("/api/transformations/:id/convert", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveTransformationJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const transformation = await storage.getScriptTransformation(id);
    if (!transformation) {
      return res.status(404).json({ error: "Transformation not found" });
    }

    const script = await storage.getLoadScript(transformation.scriptId);
    if (!script) {
      return res.status(404).json({ error: "Parent load script not found" });
    }

    // Re-parse the full parent script (preserving LIB CONNECT / preceding
    // context) and re-emit only this statement through the real engine. The
    // status still comes straight from emitter fidelity, so a re-convert can
    // never fabricate "converted" for a placeholder / manual-review emission.
    const converted = convertSingleStatement(script.originalContent, {
      originalCode: transformation.originalCode,
      tableName: transformation.tableName,
    });
    if (!converted) {
      return res.status(422).json({
        error: "Could not locate the original statement within its parent script",
      });
    }

    const updated = await auditedGovernanceMutation(
      req,
      (s) => s.updateScriptTransformation(id, {
        transformationType: converted.transformationType,
        powerQueryM: converted.powerQueryM,
        conversionStatus: converted.conversionStatus,
        confidenceScore: converted.confidenceScore,
        notes: converted.notes,
      }),
      () => ({
        action: "governance_record_updated",
        recordType: "script_transformation",
        recordId: id,
        jobId: script.jobId,
        details: { source: "convert", scriptId: script.id },
      }),
    );

    res.json(updated);
  }));

  app.get("/api/data-lineage/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const lineage = await storage.getDataLineage(String(req.params.jobId));
    res.json(lineage);
  }));

  app.post("/api/data-lineage", requireAuth, requireMinRole("analyst"), validate(insertDataLineageSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveBodyJob,
  }), asyncHandler(async (req: Request, res: Response) => {
    const lineage = await auditedGovernanceMutation(
      req,
      (s) => s.createDataLineage(req.body),
      (lineage) => ({
        action: "governance_record_created",
        recordType: "data_lineage",
        recordId: lineage.id,
        jobId: lineage.jobId,
      }),
    );
    res.status(201).json(lineage);
  }));

  app.get("/api/visual-mappings/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const mappings = await storage.getVisualMappings(String(req.params.jobId));
    res.json(mappings);
  }));

  app.post("/api/visual-mappings", requireAuth, requireMinRole("analyst"), validate(insertVisualMappingSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveBodyJob,
  }), asyncHandler(async (req: Request, res: Response) => {
    const mapping = await auditedGovernanceMutation(
      req,
      (s) => s.createVisualMapping(req.body),
      (mapping) => ({
        action: "governance_record_created",
        recordType: "visual_mapping",
        recordId: mapping.id,
        jobId: mapping.jobId,
      }),
    );
    res.status(201).json(mapping);
  }));

  app.patch("/api/visual-mappings/:id", requireAuth, requireMinRole("analyst"), validate(insertVisualMappingSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: async (req) => {
      const mapping = await storage.getVisualMapping(String(req.params.id));
      if (!mapping?.jobId) return null;
      const job = await storage.getConversionJob(mapping.jobId);
      if (!job) return null;
      return { id: job.id, department: job.department, dataClass: job.dataClass };
    },
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getVisualMapping(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "Visual mapping not found" });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "jobId") && req.body.jobId !== current.jobId) {
      return res.status(400).json({ error: "Visual mapping job cannot be changed" });
    }
    const mapping = await auditedGovernanceMutation(
      req,
      (s) => s.updateVisualMapping(String(req.params.id), req.body),
      (mapping) => mapping ? ({
        action: "governance_record_updated",
        recordType: "visual_mapping",
        recordId: mapping.id,
        jobId: mapping.jobId,
      }) : null,
    );
    if (!mapping) {
      return res.status(404).json({ error: "Visual mapping not found" });
    }
    res.json(mapping);
  }));

  app.get("/api/themes/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const themes = await storage.getThemeDefinitions(String(req.params.jobId));
    res.json(themes);
  }));

  app.post("/api/themes", requireAuth, requireMinRole("analyst"), validate(insertThemeDefinitionSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveBodyJob,
  }), asyncHandler(async (req: Request, res: Response) => {
    const theme = await auditedGovernanceMutation(
      req,
      (s) => s.createThemeDefinition(req.body),
      (theme) => ({
        action: "governance_record_created",
        recordType: "theme_definition",
        recordId: theme.id,
        jobId: theme.jobId,
      }),
    );
    res.status(201).json(theme);
  }));

  // Task #291 kept this at requireAuth (read-only projection, no
  // governance-mutation audit). Task #416 adds a `file_downloaded` row:
  // the file-egress audit policy covers read-only exports too.
  app.post("/api/themes/:id/export", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: async (req) => {
      const theme = await storage.getThemeDefinition(String(req.params.id));
      if (!theme?.jobId) return null;
      const job = await storage.getConversionJob(theme.jobId);
      if (!job) return null;
      return { id: job.id, department: job.department, dataClass: job.dataClass };
    },
  }), asyncHandler(async (req: Request, res: Response) => {
    const themeData = await storage.getThemeDefinition(String(req.params.id));
    if (!themeData) {
      return res.status(404).json({ error: "Theme not found" });
    }
    
    const powerBiTheme = {
      name: themeData.name,
      dataColors: [
        themeData.primaryColor || "#0078D4",
        themeData.secondaryColors?.[0] || "#106EBE",
        "#00B294",
        "#E81123",
        "#FFB900",
        "#8764B8",
        "#00BCF2",
        "#107C10",
      ],
      background: "#FFFFFF",
      foreground: "#252423",
      tableAccent: themeData.primaryColor || "#0078D4",
      textClasses: {
        callout: {
          fontSize: 45,
          fontFace: themeData.fontFamily || "Segoe UI",
          color: "#252423",
        },
        title: {
          fontSize: 12,
          fontFace: themeData.fontFamily || "Segoe UI",
          color: "#252423",
        },
        header: {
          fontSize: 12,
          fontFace: themeData.fontFamily || "Segoe UI",
          color: "#252423",
        },
        label: {
          fontSize: 10,
          fontFace: themeData.fontFamily || "Segoe UI",
          color: "#666666",
        },
      },
      visualStyles: {
        "*": {
          "*": {
            background: [{ color: { solid: { color: "#FFFFFF" } } }],
          },
        },
      },
    };
    
    await storage.createAuditLog({
      jobId: themeData.jobId,
      action: "file_downloaded",
      details: { op: "theme_json", themeId: String(req.params.id) },
      ...getClientInfo(req),
    });

    const downloadName = (themeData.name || "theme").replace(/[^A-Za-z0-9._-]/g, "_");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}.json"`);
    res.json(powerBiTheme);
  }));

  app.get("/api/model-analysis/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const analysis = await storage.getModelAnalysis(String(req.params.jobId));
    if (!analysis) {
      return res.status(404).json({ error: "Model analysis not found" });
    }
    res.json(analysis);
  }));

  app.post("/api/model-analysis", requireAuth, requireMinRole("analyst"), validate(insertModelAnalysisSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveBodyJob,
  }), asyncHandler(async (req: Request, res: Response) => {
    const analysis = await auditedGovernanceMutation(
      req,
      (s) => s.createModelAnalysis(req.body),
      (analysis) => ({
        action: "governance_record_created",
        recordType: "model_analysis",
        recordId: analysis.id,
        jobId: analysis.jobId,
      }),
    );
    res.status(201).json(analysis);
  }));

  app.get("/api/optimization-recommendations/:analysisId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveAnalysisJob(String(req.params.analysisId)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const recommendations = await storage.getOptimizationRecommendations(String(req.params.analysisId));
    res.json(recommendations);
  }));

  app.post("/api/optimization-recommendations", requireAuth, requireMinRole("analyst"), validate(insertOptimizationRecommendationSchema), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveAnalysisJob(req.body?.analysisId ? String(req.body.analysisId) : ""),
  }), asyncHandler(async (req: Request, res: Response) => {
    const recommendation = await auditedGovernanceMutation(
      req,
      (s) => s.createOptimizationRecommendation(req.body),
      (recommendation) => ({
        action: "governance_record_created",
        recordType: "optimization_recommendation",
        recordId: recommendation.id,
        details: { analysisId: recommendation.analysisId },
      }),
    );
    res.status(201).json(recommendation);
  }));

  app.patch("/api/optimization-recommendations/:id", requireAuth, requireMinRole("analyst"), validate(insertOptimizationRecommendationSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: async (req) => {
      const recommendation = await storage.getOptimizationRecommendation(String(req.params.id));
      if (!recommendation?.analysisId) return null;
      return resolveAnalysisJob(recommendation.analysisId);
    },
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getOptimizationRecommendation(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "Optimization recommendation not found" });
    }
    if (
      Object.prototype.hasOwnProperty.call(req.body, "analysisId") &&
      req.body.analysisId !== current.analysisId
    ) {
      return res.status(400).json({ error: "Optimization recommendation analysis cannot be changed" });
    }
    const recommendation = await auditedGovernanceMutation(
      req,
      (s) => s.updateOptimizationRecommendation(String(req.params.id), req.body),
      (recommendation) => recommendation ? ({
        action: "governance_record_updated",
        recordType: "optimization_recommendation",
        recordId: recommendation.id,
        details: { analysisId: recommendation.analysisId },
      }) : null,
    );
    if (!recommendation) {
      return res.status(404).json({ error: "Optimization recommendation not found" });
    }
    res.json(recommendation);
  }));

  app.get("/api/regression-tests", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const tests = await storage.getRegressionTests(scopeFromRequest(req));
    res.json(tests);
  }));

  app.get("/api/regression-tests/job/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: resolveJobIdParam,
  }), asyncHandler(async (req: Request, res: Response) => {
    const tests = await storage.getRegressionTestsByJob(String(req.params.jobId));
    res.json(tests);
  }));

  app.get("/api/regression-tests/:id", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRegressionTestJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const test = await storage.getRegressionTest(String(req.params.id));
    if (!test) {
      return res.status(404).json({ error: "Regression test not found" });
    }
    res.json(test);
  }));

  app.post("/api/regression-tests", requireAuth, requireMinRole("analyst"), validate(insertRegressionTestSchema), bodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const test = await auditedGovernanceMutation(
      req,
      (s) => s.createRegressionTest(req.body),
      (test) => ({
        action: "governance_record_created",
        recordType: "regression_test",
        recordId: test.id,
        jobId: test.jobId,
      }),
    );
    res.status(201).json(test);
  }));

  app.patch("/api/regression-tests/:id", requireAuth, requireMinRole("analyst"), validate(insertRegressionTestSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRegressionTestJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getRegressionTest(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "Regression test not found" });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "jobId") && req.body.jobId !== current.jobId) {
      return res.status(400).json({ error: "Regression test job cannot be changed" });
    }
    const test = await auditedGovernanceMutation(
      req,
      (s) => s.updateRegressionTest(String(req.params.id), req.body),
      (test) => test ? ({
        action: "governance_record_updated",
        recordType: "regression_test",
        recordId: test.id,
        jobId: test.jobId,
      }) : null,
    );
    if (!test) {
      return res.status(404).json({ error: "Regression test not found" });
    }
    res.json(test);
  }));

  app.delete("/api/regression-tests/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRegressionTestJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteRegressionTest(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "regression_test",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Regression test not found" });
    }
    res.status(204).send();
  }));

  app.post("/api/regression-tests/:id/run", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRegressionTestJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const test = await storage.getRegressionTest(String(req.params.id));
    if (!test) {
      return res.status(404).json({ error: "Regression test not found" });
    }
    
    // Honesty policy: mirrors the `/validation-rules/:id/run` evaluator above.
    // VizShift does not yet auto-execute the source Qlik query and the target
    // Power BI query, so it NEVER fabricates a pass/fail. When the caller supplies
    // measured `qlikValue` + `powerbiValue`, we compute a REAL discrepancy against
    // the test's tolerance; otherwise the run is recorded as `pending` with no
    // fabricated values. (Previously this used `Math.random()` for everything.)
    const started = Date.now();
    const body = (req.body ?? {}) as { qlikValue?: number; powerbiValue?: number };
    const hasMeasured =
      typeof body.qlikValue === "number" && Number.isFinite(body.qlikValue) &&
      typeof body.powerbiValue === "number" && Number.isFinite(body.powerbiValue);

    let status: "passed" | "failed" | "pending";
    let discrepancyPercent: number | null;
    let errorMessage: string | null;
    let qlikValueStr: string | null;
    let powerbiValueStr: string | null;

    if (hasMeasured) {
      const q = body.qlikValue as number;
      const p = body.powerbiValue as number;
      const tolerance = test.tolerancePercent ?? 0;
      const discrepancy = q === 0 ? (p === 0 ? 0 : 100) : Math.abs((p - q) / q) * 100;
      discrepancyPercent = Math.round(discrepancy * 100) / 100;
      const passed = discrepancyPercent <= tolerance;
      status = passed ? "passed" : "failed";
      errorMessage = passed
        ? null
        : `Discrepancy ${discrepancyPercent}% exceeds tolerance ${tolerance}%`;
      qlikValueStr = JSON.stringify({ value: q });
      powerbiValueStr = JSON.stringify({ value: p });
    } else {
      status = "pending";
      discrepancyPercent = null;
      errorMessage =
        "Pending: VizShift does not auto-execute the Qlik and Power BI queries. Supply measured qlikValue and powerbiValue to record a real comparison — no result is fabricated.";
      qlikValueStr = null;
      powerbiValueStr = null;
    }

    const run = await auditedGovernanceMutation(
      req,
      async (s) => {
        const run = await s.createTestRun({
          testId: test.id,
          status,
          executionTimeMs: Date.now() - started,
          qlikValue: qlikValueStr,
          powerbiValue: powerbiValueStr,
          discrepancyPercent,
          errorMessage,
        });

        await s.updateRegressionTest(test.id, {
          lastRunAt: new Date(),
          lastStatus: status,
        });
        return run;
      },
      (run) => ({
        action: "governance_record_created",
        recordType: "regression_test_run",
        recordId: run.id,
        jobId: test.jobId,
        details: { testId: test.id, status },
      }),
    );

    res.json(run);
  }));

  app.get("/api/test-runs/:testId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveRegressionTestJob(String(req.params.testId)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const runs = await storage.getTestRuns(String(req.params.testId));
    res.json(runs);
  }));

  app.get("/api/test-schedules", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const schedules = await storage.getTestSchedules(scopeFromRequest(req));
    res.json(schedules);
  }));

  app.post("/api/test-schedules", requireAuth, requireMinRole("analyst"), validate(insertTestScheduleSchema), bodyJobScope, asyncHandler(async (req: Request, res: Response) => {
    const schedule = await auditedGovernanceMutation(
      req,
      (s) => s.createTestSchedule(req.body),
      (schedule) => ({
        action: "governance_record_created",
        recordType: "test_schedule",
        recordId: schedule.id,
      }),
    );
    res.status(201).json(schedule);
  }));

  app.patch("/api/test-schedules/:id", requireAuth, requireMinRole("analyst"), validate(insertTestScheduleSchema.partial()), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveTestScheduleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const current = await storage.getTestSchedule(String(req.params.id));
    if (!current) {
      return res.status(404).json({ error: "Test schedule not found" });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "jobId") && req.body.jobId !== current.jobId) {
      return res.status(400).json({ error: "Test schedule job cannot be changed" });
    }
    const schedule = await auditedGovernanceMutation(
      req,
      (s) => s.updateTestSchedule(String(req.params.id), req.body),
      (schedule) => schedule ? ({
        action: "governance_record_updated",
        recordType: "test_schedule",
        recordId: schedule.id,
      }) : null,
    );
    if (!schedule) {
      return res.status(404).json({ error: "Test schedule not found" });
    }
    res.json(schedule);
  }));

  app.delete("/api/test-schedules/:id", requireAuth, requireMinRole("analyst"), requireScope({
    action: "abac_scope_denied",
    resolveJob: (req) => resolveTestScheduleJob(String(req.params.id)),
  }), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteTestSchedule(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "test_schedule",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Test schedule not found" });
    }
    res.status(204).send();
  }));
}
