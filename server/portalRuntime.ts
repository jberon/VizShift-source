import type { Express } from "express";
import { csrfProtection } from "./middleware/csrf";
import { resolveDbProvider } from "./db/provider";
import { isRecoveryExemptPortalBoot } from "../scripts/migration-recovery";

/** Explicit restricted runtime, not a waiver of migration/recovery safeguards. */
export function isStatelessPortalBoot(env: NodeJS.ProcessEnv = process.env): boolean {
  return isRecoveryExemptPortalBoot(env, resolveDbProvider);
}

/** Mount only stateless endpoints. Never load the full route/session registry. */
export async function registerStatelessPortalRoutes(app: Express): Promise<void> {
  if (!isStatelessPortalBoot()) throw new Error("Restricted portal startup was not explicitly enabled");
  const [{ registerSingleExpressionConversionRoute }, { portalHtml, portalScript }] = await Promise.all([
    import("./routes/singleExpression"),
    import("./portalPage"),
  ]);

  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.get("/", (_req, res) => res.type("html").send(portalHtml));
  app.get("/portal.js", (_req, res) => res.type("application/javascript").send(portalScript));
  app.get("/api/portal-status", (_req, res) => res.json({
    portalOnly: true,
    stateless: true,
    demoData: false,
    databaseAvailable: false,
  }));
  app.get("/api/health", (_req, res) => res.json({
    status: "ok",
    mode: "stateless_portal",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: { status: "disabled", reason: "Restricted portal; database was not opened" },
  }));
  // Same schema, engine, and response as the normal app. No cookie/session auth
  // is needed for this explicitly public, stateless endpoint; retain CSRF checks.
  registerSingleExpressionConversionRoute(app, csrfProtection);

  // No database-backed routes, session store, source downloads, object reads,
  // or background workers are registered in this process.
  app.use("/api", (_req, res) => res.status(503).json({
    error: "This endpoint is unavailable in the restricted VizShift portal. Database-backed features are disabled.",
    code: "PORTAL_DATABASE_DISABLED",
  }));
  app.use((_req, res) => res.status(404).type("text/plain").send(
    "Unavailable in the restricted VizShift portal. Open / for expression conversion.",
  ));
}