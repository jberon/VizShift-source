import "./loadEnv";
import "./proxySupport";
import express, { type Request, Response, NextFunction } from "express";
import { errorHandler } from "./middleware/errorHandler";
import { serveStatic } from "./static";
import { createServer } from "http";
import { requestId } from "./middleware/requestId";
import { httpLogger, logger } from "./middleware/logger";
import { securityHeaders } from "./middleware/security";
import { globalLimiter, authLimiter, adminLimiter, aiLimiter } from "./middleware/rateLimit";
import { requestTimeout } from "./middleware/timeout";
import {
  bootSecrets,
  validateProductionSecrets,
} from "./services/secrets/provider";
import {
  computeSecurityPosture,
  postureEnforcementIsStrict,
} from "./services/securityPosture";
import { isStatelessPortalBoot, registerStatelessPortalRoutes } from "./portalRuntime";
import { isSqliteReadOnlyCutoverBoot } from "../scripts/migration-recovery";
import { resolveDbProvider } from "./db/provider";
import {
  assertDesktopConfiguration,
  desktopRequestDefense,
  isDesktopMode,
} from "./desktop/runtime";
import { drainDesktopWorker, installDesktopStdinLifecycle } from "./desktop/lifecycle";
import type { WorkerSupervisorHandle } from "./services/workerSupervisor";

const app = express();
const httpServer = createServer(app);

// Sprint #10: trust the first hop of X-Forwarded-For. The on-prem
// deployment puts nginx/F5 in front of the Node process; without this
// every IP-based check (rate limiter, audit log) records the proxy IP.
app.set("trust proxy", 1);
// A packaged desktop process is a loopback application, not a miniature
// website. Enforce that boundary before logging, parsing, sessions, or routes.
app.use(desktopRequestDefense);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

// Order matters: requestId must precede httpLogger so every line
// carries the correlation id; security headers and timeout come early
// so even bodies that fail validation get the protection.
app.use(requestId);
app.use(httpLogger);
app.use(securityHeaders());
app.use(requestTimeout({
  defaultMs: parseInt(process.env.REQUEST_TIMEOUT_MS || "30000", 10),
  // Long-running endpoints bypass the timeout. Conversion runs on the
  // worker, but the upload itself can legitimately take minutes.
  // Long-running endpoints bypass the timeout. The validated-PBIX
  // upload from the Windows postprocess sidecar can be hundreds of
  // MB over slow internal links — exempt only the upload path
  // itself, not the whole postprocess namespace, so claim/result
  // still benefit from the default timeout. The bypass uses prefix
  // matching, so the "/validated-pbix" suffix on the per-job route
  // matches /api/postprocess/jobs/:id/validated-pbix uniquely.
  bypass: [
    "/api/jobs/upload",
    "/api/jobs/import",
    "/api/qlik-import",
  ],
  bypassPattern: /^\/api\/postprocess\/jobs\/[^/]+\/validated-pbix$/,
}));

// Rate limiters: order them most-specific first so they win the match.
app.use(["/api/auth", "/api/login", "/api/register"], authLimiter);
app.use("/api/admin", adminLimiter);
// Stricter cap on the AI chat endpoint — each request burns OpenAI tokens.
// The shared-password gate is the primary defense; this is the cost bound.
app.use("/api/ai", aiLimiter);
app.use("/api", globalLimiter);

// Boot the SecretsProvider: prime the in-memory cache from the
// configured backend (env / vault / cyberark) so every sync consumer
// (gate middleware, KEK provider, secretCrypto, etc.) reads through
// the same source of truth. `await` happens inside the async IIFE
// below; the validation gate runs immediately after.
const SECRET_NAMES = [
  "SESSION_SECRET",
  "SHARED_GATE_PASSWORD",
  "MSSQL_CONNECTION_STRING",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OIDC_CLIENT_SECRET",
  "SAML_PRIVATE_KEY",
  "SAML_DECRYPTION_PVK",
  "AZURE_CLIENT_SECRET",
  "AZURE_KEY_VAULT_URL",
  "AZURE_KEY_NAME",
  "AZURE_KEY_VERSION",
  "THALES_CIPHERTRUST_URL",
  "THALES_KEY_NAME",
  "THALES_API_TOKEN",
  "THALES_KEY_VERSION",
  "VAULT_APPROLE_SECRET_ID",
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
];

app.use(
  express.json({
    // Bodies above 2MB are almost certainly an attack or a misuse —
    // legitimate uploads use multipart on /api/jobs/upload, which is
    // handled by multer with its own size cap.
    limit: process.env.JSON_BODY_LIMIT || "2mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false, limit: "1mb" }));

/**
 * Legacy log() helper — now defined in the leaf module `./log` (so shared
 * engine code can import it without booting this entrypoint); re-exported
 * here so existing `from "./index"` call sites keep compiling.
 */
import { log } from "./log";
export { log };

// Skip server bootstrap when imported by vitest — server/index.test.ts only
// needs the exported `log` helper, and running registerRoutes during module
// load triggers a vite-node TDZ on the auth middleware import.
const isVitest = !!process.env.VITEST;
// dist/worker.cjs bundles this module for its `log` re-export; script/build.ts
// compiles VIZSHIFT_ENTRY to "worker" in that artifact so this API bootstrap
// (secrets boot, route registration, httpServer.listen) is statically disabled
// there. listen() uses reusePort, so a second listener from a worker process
// on the same host would otherwise silently steal a share of API traffic.
// When running the worker from source, export VIZSHIFT_ENTRY=worker.
const isWorkerEntry = process.env.VIZSHIFT_ENTRY === "worker";
if (!isVitest && !isWorkerEntry) (async () => {
  assertDesktopConfiguration();
  let workerSupervisor: WorkerSupervisorHandle | null = null;
  let shuttingDown = false;
  let shutdownInProgress = false;
  // Hold admission throughout a drain, including after an unconfirmed deadline.
  app.use((_req, res, next) => {
    if (shuttingDown) {
      res.status(503).json({ message: "Desktop is stopping; worker exit is pending." });
      return;
    }
    next();
  });

  const shutdownDesktop = async (): Promise<void> => {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    shuttingDown = true;
    const completed = await drainDesktopWorker(workerSupervisor, async () => {
      await new Promise<void>((resolve) => {
        const force = setTimeout(() => {
          httpServer.closeAllConnections?.();
          resolve();
        }, 10_000);
        httpServer.close(() => {
          clearTimeout(force);
          resolve();
        });
        httpServer.closeIdleConnections?.();
      });

      try {
        const { db } = await import("./db");
        await db.destroy();
      } catch {
        // Shutdown remains best-effort; never print raw driver/path diagnostics.
      }
      try {
        const { getSecretsProvider } = await import("./services/secrets/provider");
        await getSecretsProvider().shutdown?.();
      } catch {
        // Same diagnostic hygiene as the DB close.
      }
      process.exit(0);
    });
    if (!completed) {
      // Keep the API/launcher and ownership alive, with admission held.
      log("Desktop shutdown incomplete: owned worker is still running. Wait, then choose Quit again.", "warn");
      shutdownInProgress = false;
    }
  };
  // Prime the secrets provider before anything else touches a secret.
  await bootSecrets(SECRET_NAMES);
  const statelessPortal = isStatelessPortalBoot();
  const readOnlySqlite = isSqliteReadOnlyCutoverBoot(process.env, resolveDbProvider);

  // Local (SQLite) zero-config boot — deliberately AFTER bootSecrets so
  // the provider guard's "is MSSQL configured?" probe sees vault/cyberark-
  // managed connection strings through the primed cache, and BEFORE the
  // production validation gate below so the auto-minted local
  // SESSION_SECRET is already in place when the gate checks it. No-op
  // under DB_PROVIDER=mssql; on ambiguous config this throws the
  // refuse-to-guess provider error, which is the intended fail-closed
  // boot behavior (protects existing SQL Server data from a silently
  // empty SQLite boot).
  if (!statelessPortal && !readOnlySqlite) {
    const { ensureSqliteReady, primeLocalSessionSecretEnv } = await import(
      "./db/sqliteBoot"
    );
    await ensureSqliteReady();
    primeLocalSessionSecretEnv();
  }

  // Production gate (G9 + secrets validation). Closes assessment gap
  // G4: every secret read goes through the provider, so validation
  // here covers env-, Vault-, and CyberArk-backed installs uniformly.
  if (process.env.NODE_ENV === "production") {
    const issues = validateProductionSecrets();
    if (issues.length > 0) {
      for (const issue of issues) {
        logger.fatal({ secret: issue.name, reason: issue.reason }, "Refusing to start");
      }
      process.exit(1);
    }

    // Task #250 — loud, audited boot-time security-posture report.
    // Local KEK / env secrets ship as documented "conditionally closed"
    // gaps (90-day HSM/Vault grace); make that posture LOUD instead of
    // silent. "Audited" here = a stable-coded structured WARN shipped to
    // the SIEM (Loki/Splunk) pipeline — a boot config event is telemetry,
    // not a user-on-PHI action, and a new audit_logs action would need a
    // client label map owned by the UX task. The live posture is also on
    // /api/health. Default is warn-only; SECURITY_POSTURE_ENFORCEMENT=strict
    // makes it fail-closed. See threat_model G3/G7 + docs/honesty-policy.md.
    const posture = computeSecurityPosture();
    if (posture.operatorPending.length > 0) {
      for (const item of posture.operatorPending) {
        logger.warn(
          {
            event: "security_posture_operator_pending",
            control: item.id,
            provider: item.provider,
            guarantee: item.guarantee,
            remediation: item.remediation,
          },
          `Security posture: ${item.title} is operator-pending — ${item.detail}`,
        );
      }
      if (postureEnforcementIsStrict()) {
        logger.fatal(
          {
            event: "security_posture_enforcement_block",
            pending: posture.operatorPending.map((i) => i.id),
          },
          "Refusing to start: SECURITY_POSTURE_ENFORCEMENT=strict and one or more security controls are operator-pending",
        );
        process.exit(1);
      } else {
        logger.warn(
          {
            event: "security_posture_summary",
            pending: posture.operatorPending.map((i) => i.id),
          },
          `Security posture: ${posture.operatorPending.length} control(s) operator-pending — set SECURITY_POSTURE_ENFORCEMENT=strict to fail closed.`,
        );
      }
    } else {
      logger.info(
        { event: "security_posture_hardened" },
        "Security posture: all tracked controls enforced (external KEK + secrets manager).",
      );
    }
  }

  if (readOnlySqlite) {
    const { registerSqliteReadOnlyRoutes } = await import("./sqliteReadOnlyRuntime");
    registerSqliteReadOnlyRoutes(app);
  } else if (statelessPortal) {
    await registerStatelessPortalRoutes(app);
  } else {
    const { registerRoutes } = await import("./routes");
    await registerRoutes(httpServer, app);
  }

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (statelessPortal || readOnlySqlite) {
    // Limited runtimes supply an honest shell, never the full writable SPA.
  } else if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // Terminal error middleware, mounted after static/vite so even asset-path
  // errors get the same production-safe envelope. registerRoutes already
  // mounts `errorHandler` at the end of the /api stack; the duplicate inline
  // handler that used to live here returned raw `err.message` to clients in
  // every environment — a production information-leak risk — and used an
  // inconsistent `{message}` shape instead of the standard `{error, code?}`.
  app.use(errorHandler);

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  // HOST defaults to all interfaces (right for Docker / reverse-proxied
  // installs); locked-down hosts can set HOST=127.0.0.1 or a specific IP.
  const host = process.env.HOST || "0.0.0.0";
  // Node rejects reusePort on Windows. Keep the existing hosted/Linux
  // behavior while omitting the unsupported flag for every Windows launch
  // (including a packaged desktop process).
  const listenOptions = process.platform === "win32" || isDesktopMode()
    ? { port, host }
    : { port, host, reusePort: true };
  httpServer.listen(
    listenOptions,
    async () => {
      log(`serving on port ${port}`);
      if (readOnlySqlite) {
        log("SQLite read-only cutover: pending migrations retained; no database writes, sessions, or background jobs.");
        return;
      }
      if (statelessPortal) {
        log("Restricted VizShift portal: database unopened; migrations, sessions, and background jobs disabled.");
        return;
      }
      try {
        const { loadStoredCredentials } = await import("./services/openaiClient");
        await loadStoredCredentials();
        log("AI credentials cache primed from app_settings");
      } catch (err) {
        log(`AI credentials cache load failed (non-fatal): ${(err as Error).message}`, "warn");
      }

      // Task #390 — one-time backfill of job_qvd_index (indexed QVD facts
      // for producer lookups + registry-impact scans) for jobs converted
      // before the table existed. Marker-guarded (app_settings) so it runs
      // once per install; idempotent, so a failed run simply retries on
      // next boot. Runs after listen so boot latency never depends on job
      // history size; new report writes stamp the index inline regardless.
      void (async () => {
        try {
          const [{ db }, { backfillJobQvdIndex }] = await Promise.all([
            import("./db"),
            import("./storage/jobQvdIndexSync"),
          ]);
          const result = await backfillJobQvdIndex(db, {
            log: (message, level) => log(message, level ?? "info"),
          });
          if (!result.skipped) {
            log(
              `job_qvd_index backfill: ${result.scanned} job(s) indexed, ${result.indexedRows} rows, ${result.failedJobs} failure(s)`,
            );
          }
        } catch (err) {
          log(
            `job_qvd_index backfill failed (producer/impact lookups cover already-indexed jobs only; retries next boot): ${(err as Error).message}`,
            "error",
          );
        }
      })();
      // No auto-seed on boot: sample/demo data is loaded on demand by an
      // admin via POST /api/seed (Settings → Sample data) and is fully
      // removable. On-prem installs must never receive unrequested data.

      // Task #37: nightly registry-drift scheduler. Lives in the API
      // server (not the optional external worker) because the API is
      // always running. Set REGISTRY_DRIFT_SCHEDULER=off to opt out
      // (e.g. if you host it from the external worker process).
      if ((process.env.REGISTRY_DRIFT_SCHEDULER ?? "on").toLowerCase() !== "off") {
        try {
          const { startRegistryDriftScheduler } = await import(
            "./worker/registryDriftScheduler"
          );
          startRegistryDriftScheduler();
        } catch (err) {
          log(
            `Registry drift scheduler failed to start (non-fatal): ${(err as Error).message}`,
            "warn",
          );
        }
      }

      // Task #546 — daily dependency-audit refresh so the Go-Live
      // Cockpit's server evidence AND the separately bound Windows artifact
      // evidence refresh without anyone opening a page. Opt out via
      // DEP_AUDIT_SCHEDULER=off; Windows evidence still expires after 48h.
      if ((process.env.DEP_AUDIT_SCHEDULER ?? "on").toLowerCase() !== "off") {
        try {
          const { startDepAuditScheduler } = await import(
            "./worker/depAuditScheduler"
          );
          startDepAuditScheduler();
        } catch (err) {
          log(
            `Dependency-audit scheduler failed to start (non-fatal): ${(err as Error).message}`,
            "warn",
          );
        }
      }

      // Task #330 — daily automatic local-backup scheduler (sqlite
      // installs only; the scheduler itself no-ops on MSSQL and when the
      // Settings toggle is off). Opt out via LOCAL_BACKUP_SCHEDULER=off.
      if ((process.env.LOCAL_BACKUP_SCHEDULER ?? "on").toLowerCase() !== "off") {
        try {
          const { startLocalBackupScheduler } = await import(
            "./worker/localBackupScheduler"
          );
          startLocalBackupScheduler();
        } catch (err) {
          log(
            `Local backup scheduler failed to start (non-fatal): ${(err as Error).message}`,
            "warn",
          );
        }
      }

      // Task #136 — monthly per-org chargeback scheduler. Same
      // operational shape as the registry drift scheduler: lives in
      // the API server, opt out via CHARGEBACK_SCHEDULER=off.
      if ((process.env.CHARGEBACK_SCHEDULER ?? "on").toLowerCase() !== "off") {
        try {
          const { startChargebackScheduler } = await import(
            "./worker/chargebackScheduler"
          );
          startChargebackScheduler();
        } catch (err) {
          log(
            `Chargeback scheduler failed to start (non-fatal): ${(err as Error).message}`,
            "warn",
          );
        }
      }

      // Task #492 — Fabric run follower: polls in-flight Copy job runs
      // server-side so terminal outcomes are stamped and arrival
      // verification fires even with no browser open. Same operational
      // shape as the drift scheduler; opt out via FABRIC_RUN_FOLLOWER=off.
      if ((process.env.FABRIC_RUN_FOLLOWER ?? "on").toLowerCase() !== "off") {
        try {
          const { startFabricRunFollower } = await import(
            "./worker/fabricRunFollower"
          );
          startFabricRunFollower();
        } catch (err) {
          log(
            `Fabric run follower failed to start (non-fatal): ${(err as Error).message}`,
            "warn",
          );
        }
      }

      // Plug-and-play production for single hosts: WORKER_MODE=supervised
      // makes this process spawn + supervise the conversion worker as a
      // CHILD process — Task #124's isolation without asking the operator
      // to script and babysit a second service. Scale-out installs keep
      // WORKER_MODE=external with their own worker deployments.
      if ((process.env.WORKER_MODE ?? "").toLowerCase() === "supervised") {
        try {
          const { startWorkerSupervisor } = await import(
            "./services/workerSupervisor"
          );
          workerSupervisor = startWorkerSupervisor({
            log,
            // The API process owns graceful lifecycle; avoid the supervisor's
            // immediate signal-exit handlers bypassing HTTP/DB drain.
            registerSignalHandlers: !isDesktopMode(),
          });
        } catch (err) {
          log(
            `Worker supervisor failed to start: ${(err as Error).message} — conversion jobs will stay queued until a worker process runs`,
            "error",
          );
        }
      }

      if (isDesktopMode()) {
        installDesktopStdinLifecycle(process.stdin, shutdownDesktop);
      }
    },
  );
})();
