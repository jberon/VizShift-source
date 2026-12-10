import type { Express } from "express";
import { csrfProtection } from "./middleware/csrf";
import { resolveDbProvider } from "./db/provider";
import { resolveSqlitePath } from "./db.sqlite";
import { inspectSqliteReadOnlyCutover } from "./db/sqliteBootCompatibility";
import { isSqliteReadOnlyCutoverBoot } from "../scripts/migration-recovery";
import { registerSingleExpressionConversionRoute } from "./routes/singleExpression";
import { portalHtml, portalScript } from "./portalPage";

/**
 * Existing SQLite is inspected read-only, then closed. Never load sessions,
 * full routes, or workers over a schema with unapplied migrations.
 */
export function registerSqliteReadOnlyRoutes(app: Express): void {
  if (!isSqliteReadOnlyCutoverBoot(process.env, resolveDbProvider)) {
    throw new Error("SQLite read-only cutover is not enabled");
  }
  const schema = inspectSqliteReadOnlyCutover(resolveSqlitePath());
  const html = portalHtml
    .replace("Expression portal", "Read-only SQLite cutover")
    .replace("Restricted portal", "Read-only SQLite")
    .replace(
      "This cutover portal runs the VizShift expression converter without opening a database.",
      "The existing SQLite database was checked read-only. Pending migrations were not applied. Only expression conversion is available.",
    )
    .replace("in this restricted runtime", "during this read-only cutover");
  app.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  app.get("/", (_req, res) => res.type("html").send(html));
  app.get("/portal.js", (_req, res) => res.type("application/javascript").send(portalScript));
  app.get("/api/portal-status", (_req, res) => res.json({
    portalOnly: false, stateless: false, readOnly: true, databaseAvailable: false,
  }));
  app.get("/api/health", (_req, res) => res.json({
    status: "ok", mode: "sqlite_read_only", timestamp: new Date().toISOString(), uptime: process.uptime(),
    database: { status: "read_only", ...schema, fullApplicationCompatible: false },
  }));
  registerSingleExpressionConversionRoute(app, csrfProtection);
  app.use("/api", (_req, res) => res.status(503).json({
    code: "SQLITE_READ_ONLY_CUTOVER",
    error: "Database-backed features are unavailable during the read-only SQLite cutover. No migrations or writes are permitted.",
  }));
  app.use((_req, res) => res.status(404).type("text/plain").send("Unavailable during the read-only SQLite cutover. Open /."));
}