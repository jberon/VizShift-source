import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { parsePageParams } from "./pagination";
import { validate } from "../middleware/validate";
import { insertExpressionSchema } from "@shared/schema";
import { translateQlikToDAX, getCommonTranslations } from "../expressionTranslator";
import { ConversionEngine } from "../services/conversionEngine";
import { getPatternCount, ALL_PATTERNS } from "../services/patternLibrary";

const conversionEngine = new ConversionEngine();

const convertContextSchema = z.object({
  tableName: z.string().optional(),
  sortColumn: z.string().optional(),
  groupColumn: z.string().optional(),
}).optional();

const convertSingleSchema = z.object({
  expression: z.string().min(1),
  expressionType: z.enum(["set_analysis", "aggr", "inter_record", "script", "general", "auto"]).default("auto"),
  // Must-fix #2: accept tableName / owningTable aliases (Morgan convert probes)
  // in addition to nested context.tableName. Zod strips unknown keys otherwise.
  tableName: z.string().min(1).optional(),
  owningTable: z.string().min(1).optional(),
  context: convertContextSchema,
});

const batchConvertSchema = z.object({
  expressions: z.array(z.object({
    id: z.string(),
    expression: z.string().min(1),
    type: z.enum(["set_analysis", "aggr", "inter_record", "script", "general", "auto"]).optional(),
    tableName: z.string().min(1).optional(),
    owningTable: z.string().min(1).optional(),
    context: convertContextSchema,
  })).min(1).max(100),
});

const daxOptimizeSchema = z.object({
  expression: z.string().min(1),
});

export function registerExpressionRoutes(app: Express): void {
  app.get("/api/expressions", asyncHandler(async (req: Request, res: Response) => {
    const limitRaw = req.query.limit;
    if (limitRaw !== undefined) {
      const { limit, offset } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 50 });
      const [data, total] = await Promise.all([
        storage.getExpressions({ limit, offset }),
        storage.getExpressionsCount(),
      ]);
      return res.json({ data, total, limit, offset });
    }
    const exprs = await storage.getExpressions();
    res.json(exprs);
  }));

  app.get("/api/expressions/common-translations", asyncHandler(async (req: Request, res: Response) => {
    const commonTranslations = getCommonTranslations();
    res.json(commonTranslations);
  }));

  app.get("/api/expressions/pattern-stats", asyncHandler(async (_req: Request, res: Response) => {
    const stats = conversionEngine.getPatternStatistics();
    res.json(stats);
  }));

  app.get("/api/expressions/patterns", asyncHandler(async (_req: Request, res: Response) => {
    const patterns = ALL_PATTERNS.map(p => ({
      id: p.id,
      category: p.category,
      description: p.description,
      confidence: p.confidence,
    }));
    res.json(patterns);
  }));

  app.get("/api/expressions/:id", asyncHandler(async (req: Request, res: Response) => {
    const expr = await storage.getExpression(String(req.params.id));
    if (!expr) {
      return res.status(404).json({ error: "Expression not found" });
    }
    res.json(expr);
  }));

  app.post("/api/expressions", requireAuth, validate(insertExpressionSchema), asyncHandler(async (req: Request, res: Response) => {
    const expr = await storage.createExpression(req.body);
    res.status(201).json(expr);
  }));

  app.patch("/api/expressions/:id", requireAuth, validate(insertExpressionSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const expr = await storage.updateExpression(String(req.params.id), req.body);
    if (!expr) {
      return res.status(404).json({ error: "Expression not found" });
    }
    res.json(expr);
  }));

  app.delete("/api/expressions/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    await storage.deleteExpression(String(req.params.id));
    res.status(204).send();
  }));

  app.post("/api/expressions/translate", requireAuth, validate(z.object({ qlikExpression: z.string().min(1), tableName: z.string().min(1).optional() })), asyncHandler(async (req: Request, res: Response) => {
    const { qlikExpression, tableName } = req.body;

    const expressions = await storage.getExpressions();
    const knownTranslation = expressions.find(e =>
      e.qlikExpression.toLowerCase().trim() === qlikExpression.toLowerCase().trim()
    );

    if (knownTranslation && knownTranslation.daxExpression) {
      return res.json({
        original: qlikExpression,
        translated: knownTranslation.daxExpression,
        source: "library",
        confidence: "high",
        warnings: [],
        notes: knownTranslation.notes,
      });
    }

    const result = translateQlikToDAX(qlikExpression, typeof tableName === "string" && tableName.trim() ? { tableName: tableName.trim() } : undefined);
    res.json({
      original: result.original,
      translated: result.translated,
      source: "engine",
      type: result.type,
      confidence: result.confidence,
      warnings: result.warnings,
    });
  }));

  app.post("/api/expressions/convert", requireAuth, validate(convertSingleSchema), asyncHandler(async (req: Request, res: Response) => {
    const result = await conversionEngine.convert(req.body);
    res.json(result);
  }));

  app.post("/api/expressions/batch-convert", requireAuth, validate(batchConvertSchema), asyncHandler(async (req: Request, res: Response) => {
    const result = await conversionEngine.convertBatch(req.body);
    res.json(result);
  }));

  app.post("/api/expressions/optimize-dax", requireAuth, validate(daxOptimizeSchema), asyncHandler(async (req: Request, res: Response) => {
    const { expression } = req.body;
    const suggestions: { type: string; description: string; severity: string; original: string; optimized: string }[] = [];

    if (/CALCULATE\s*\(\s*CALCULATE/i.test(expression)) {
      suggestions.push({
        type: "storage_engine",
        description: "Nested CALCULATE detected - consider merging filter contexts",
        severity: "high",
        original: expression,
        optimized: expression.replace(/CALCULATE\s*\(\s*CALCULATE\s*\(([^)]+)\)\s*,\s*([^)]+)\)/i, "CALCULATE($1, $2)"),
      });
    }

    if (/FILTER\s*\(\s*ALL\s*\(/i.test(expression)) {
      suggestions.push({
        type: "formula_engine",
        description: "FILTER(ALL()) can often be replaced with KEEPFILTERS for better performance",
        severity: "medium",
        original: expression,
        optimized: expression.replace(/FILTER\s*\(\s*ALL\s*\(([^)]+)\)\s*,/i, "KEEPFILTERS(FILTER($1,"),
      });
    }

    if (/SUMX\s*\(\s*FILTER/i.test(expression)) {
      suggestions.push({
        type: "storage_engine",
        description: "SUMX(FILTER(...)) pattern - consider CALCULATE with KEEPFILTERS for storage engine optimization",
        severity: "medium",
        original: expression,
        optimized: expression,
      });
    }

    if (/IF\s*\(\s*HASONEVALUE/i.test(expression) || /IF\s*\(\s*ISFILTERED/i.test(expression)) {
      suggestions.push({
        type: "formula_engine",
        description: "IF(HASONEVALUE/ISFILTERED) - consider SELECTEDVALUE for cleaner pattern",
        severity: "low",
        original: expression,
        optimized: expression.replace(/IF\s*\(\s*HASONEVALUE\s*\(([^)]+)\)\s*,\s*VALUES\s*\(\1\)/i, "SELECTEDVALUE($1"),
      });
    }

    if (suggestions.length === 0) {
      suggestions.push({
        type: "info",
        description: "No immediate optimization opportunities found. Expression appears well-optimized.",
        severity: "info",
        original: expression,
        optimized: expression,
      });
    }

    res.json({
      originalExpression: expression,
      suggestions,
      overallScore: suggestions.some(s => s.severity === "high") ? 60 : suggestions.some(s => s.severity === "medium") ? 75 : 90,
    });
  }));
}
