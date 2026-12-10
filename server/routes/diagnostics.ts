/**
 * Admin diagnostic bundle (support export).
 *
 * GET /api/admin/diagnostics returns a single downloadable JSON document an
 * operator can attach to a support ticket: app/runtime versions, config
 * PRESENCE (names + set/unset only — never values), subsystem health probes,
 * queue counts, and the computed security posture.
 *
 * Redaction rules (must hold for every field added here):
 *  - never echo secret VALUES or connection strings;
 *  - never echo raw driver/SDK error messages (they can embed host:port or
 *    filesystem paths) — log them server-side, return a generic category;
 *  - never include customer data (job names, file names, PHI) — counts only.
 *
 * Exports write a chained `file_downloaded` audit row (details.op:
 * `diagnostics_bundle`) plus a structured log line. (Historical note: this
 * route once used the logger only, because a NEW audit action would have
 * required a CHECK-constraint migration — moot since exports ride the
 * existing `file_downloaded` action with a details.op discriminator.)
 */
import type { Express, Request, Response } from "express";
import { readFileSync } from "fs";
import path from "path";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { getClientInfo } from "./clientInfo";
import { logger } from "../middleware/logger";
import { ping as dbPing } from "../db";
import { getStorageAdapter } from "../storage-adapter";
import { computeSecurityPosture } from "../services/securityPosture";
import { getSecretSync } from "../services/secrets/provider";
import { outboundProxyStatus } from "../proxySupport";

/** Secrets-provider-backed values: presence via getSecretSync so vault-backed
 * installs (where process.env is intentionally empty) still report "set". */
const SECRET_BACKED = [
  "MSSQL_CONNECTION_STRING",
  "SESSION_SECRET",
  "SHARED_GATE_PASSWORD",
  "OPENAI_API_KEY",
] as const;

/**
 * Plain (non-secret) config: presence via process.env. Static property reads
 * only — the secrets-provider guard (server/services/secrets/guard.test.ts)
 * forbids dynamic env access by identifier in runtime code so every env
 * read stays greppable.
 */
function plainConfigPresence(): Record<string, "set" | "unset"> {
  const present = (v: string | undefined): "set" | "unset" => (v ? "set" : "unset");
  return {
    NODE_ENV: present(process.env.NODE_ENV),
    PORT: present(process.env.PORT),
    HOST: present(process.env.HOST),
    HTTP_PROXY: present(process.env.HTTP_PROXY || process.env.http_proxy),
    HTTPS_PROXY: present(process.env.HTTPS_PROXY || process.env.https_proxy),
    NO_PROXY: present(process.env.NO_PROXY || process.env.no_proxy),
    PUBLIC_BASE_URL: present(process.env.PUBLIC_BASE_URL),
    WORKER_MODE: present(process.env.WORKER_MODE),
    UPLOAD_MODE: present(process.env.UPLOAD_MODE),
    STORAGE_DRIVER: present(process.env.STORAGE_DRIVER),
    SECRETS_PROVIDER: present(process.env.SECRETS_PROVIDER),
    KEK_PROVIDER: present(process.env.KEK_PROVIDER),
    LOG_LEVEL: present(process.env.LOG_LEVEL),
    AUTH_DISABLED: present(process.env.AUTH_DISABLED),
    RETENTION_PURGE_AFTER_DAYS: present(process.env.RETENTION_PURGE_AFTER_DAYS),
    REQUEST_TIMEOUT_MS: present(process.env.REQUEST_TIMEOUT_MS),
    JSON_BODY_LIMIT: present(process.env.JSON_BODY_LIMIT),
  };
}

function appVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"),
    ) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

async function timedProbe(
  label: string,
  fn: () => Promise<void>,
  timeoutMs = 2000,
): Promise<ProbeResult> {
  const started = Date.now();
  try {
    await Promise.race([
      fn(),
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error(`${label} probe timeout`)), timeoutMs),
      ),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    // Full detail goes to server logs only — the bundle gets a category.
    logger.warn(
      { event: "diagnostics_probe_failed", probe: label, error: raw },
      "diagnostics probe failed",
    );
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: raw.includes("probe timeout") ? "probe timeout" : "probe failed",
    };
  }
}

export function registerDiagnosticsRoutes(app: Express): void {
  app.get(
    "/api/admin/diagnostics",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const [db, storageHealth] = await Promise.all([
        timedProbe("db", async () => {
          await dbPing();
        }),
        timedProbe("storage", async () => {
          const r = await getStorageAdapter().ping();
          if (!r?.ok) throw new Error("storage adapter reported not-ok");
        }),
      ]);

      let aiConfigured = false;
      try {
        // Dynamic import mirrors /api/health: the AI module is optional and
        // must never take the diagnostics endpoint down with it.
        const { isAiConfigured } = await import("../services/openaiClient");
        aiConfigured = isAiConfigured();
      } catch {
        aiConfigured = false;
      }

      let queue: unknown;
      try {
        queue = await storage.getDashboardStats();
      } catch {
        queue = { error: "unavailable" };
      }

      const mem = process.memoryUsage();
      const bundle = {
        bundle: "vizshift-diagnostics",
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        app: { name: "vizshift", version: appVersion() },
        runtime: {
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          uptimeSec: Math.round(process.uptime()),
          memory: {
            rssBytes: mem.rss,
            heapUsedBytes: mem.heapUsed,
            heapTotalBytes: mem.heapTotal,
          },
        },
        // Names + set/unset only. Values are NEVER included.
        config: {
          secrets: Object.fromEntries(
            SECRET_BACKED.map((k) => [k, getSecretSync(k) ? "set" : "unset"]),
          ),
          settings: plainConfigPresence(),
        },
        health: {
          db,
          storage: storageHealth,
          // Task #309: locked-down networks need to see at a glance whether
          // the app will route AI traffic through their corporate proxy.
          ai: { configured: aiConfigured, outboundProxy: outboundProxyStatus() },
        },
        queue,
        securityPosture: computeSecurityPosture(),
      };

      const info = getClientInfo(req);
      logger.info(
        {
          event: "diagnostic_bundle_exported",
          userId: info.userId ?? null,
          ip: info.ipAddress,
        },
        "admin exported diagnostic bundle",
      );
      // Task #416: the bundle is data egress (config presence, security
      // posture, queue stats) — chain it like every other export.
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: { op: "diagnostics_bundle" },
        ...info,
      });

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="vizshift-diagnostics-${stamp}.json"`,
      );
      res.json(bundle);
    }),
  );
}
