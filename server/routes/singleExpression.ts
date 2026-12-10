import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { ConversionEngine } from "../services/conversionEngine";

// Shared verbatim by normal application and restricted-portal startup.
// This leaf must not import storage, auth/session setup, or the route registry.
const convertSingleSchema = z.object({
  expression: z.string().min(1),
  expressionType: z.enum(["set_analysis", "aggr", "inter_record", "script", "general", "auto"]).default("auto"),
  context: z.object({
    tableName: z.string().optional(),
    sortColumn: z.string().optional(),
    groupColumn: z.string().optional(),
  }).optional(),
});

export function registerSingleExpressionConversionRoute(
  app: Express,
  accessGuard: RequestHandler,
  conversionEngine = new ConversionEngine(),
): void {
  app.post("/api/expressions/convert", accessGuard, validate(convertSingleSchema), asyncHandler(async (req: Request, res: Response) => {
    const result = await conversionEngine.convert(req.body);
    res.json(result);
  }));
}