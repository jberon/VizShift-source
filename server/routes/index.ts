import type { Express } from "express";
import { createServer, type Server } from "http";
import { registerUploadRoutes } from "./uploads";
import { errorHandler } from "../middleware/errorHandler";
import { setupAuth } from "../middleware/auth";
import { csrfProtection } from "../middleware/csrf";
import { apiAuthGate } from "../middleware/apiAuthGate";
import { sessionPolicy } from "../middleware/sessionPolicy";
import authRoutes from "./auth";
import { registerAiChatRoutes } from "./aiChat";
import { registerJobRoutes } from "./jobs";
import { registerTranslationReportRoutes } from "./translationReport";
import { registerFidelityReportRoutes } from "./fidelityReport";
import { registerDataLocationRoutes } from "./dataLocation";
import { registerPilotCoverageRoutes } from "./pilotCoverage";
import { registerLandingRequirementsRoutes } from "./landingRequirements";
import { registerPunchListRoutes } from "./punchList";
import { registerDataSourceRoutes } from "./dataSources";
import { registerExpressionRoutes } from "./expressions";
import { registerMigrationRoutes } from "./migration";
import { registerAnalysisRoutes } from "./analysis";
import { registerGovernanceRoutes } from "./governance";
import { registerAdminRoutes } from "./admin";
import { registerDiagnosticsRoutes } from "./diagnostics";
import { registerAiSettingsRoutes } from "./aiSettings";
import { registerAuthSettingsRoutes } from "./authSettings";
import { registerAiGovernanceRoutes } from "./aiGovernance";
import { registerDownloadRoutes } from "./download";
import { registerWorkerRoutes } from "./workers";
import { registerSidecarStatusRoutes } from "./sidecarStatus";
import { registerAuditRoutes } from "./audit";
import { registerAnalyticsRoutes, registerWave9Routes, registerWave10Routes, registerWave11Routes, registerWave12Routes, registerWave13Routes, registerWave14Routes, registerWave15Routes, registerWave16Routes, registerWave17Routes, registerWave18Routes } from "./analytics";
import { registerGateRoutes } from "./gate";
import { registerQvdRegistryRoutes } from "./qvdRegistry";
import { registerFabricMovementRoutes } from "./fabricMovement";
import { registerFabricMovementSummaryRoutes } from "./fabricMovementSummary";
import { registerConnectionReadinessRoutes } from "./connectionReadiness";
import { registerWatcherIngestRoute } from "./watcherIngest";
import { registerAiSuggestionRoutes } from "./aiSuggestions";
import { registerBrandingRoutes } from "./branding";
import { registerMeasureNamingRoutes } from "./measureNaming";
import { registerAdDomainRoutes } from "./adDomain";
import { registerPostprocessRoutes } from "./postprocess";
import { registerVisualFidelityRoutes } from "./visualFidelity";
import { registerConversionApprovalRoutes } from "./conversionApproval";
import { registerUserScopeRoutes } from "./userScope";
import { registerMeasureFidelitySettingsRoutes } from "./measureFidelitySettings";
import { registerIncrementalRefreshRoutes } from "./incrementalRefresh";
import { registerStorageModeRoutes } from "./storageMode";
import { registerMeteringRoutes } from "./metering";
import { registerQvdLineageRoutes } from "./qvdLineage";
import { registerQvdSupplyChainRoutes } from "./qvdSupplyChain";
import { registerQvdCollisionRoutes } from "./qvdCollisions";
import { registerQvdInventoryRoutes } from "./qvdInventory";
import { registerGroupRoleMappingRoutes } from "./groupRoleMapping";
import { registerReadinessRoutes } from "./readiness";
import { registerAutopilotRoutes } from "./autopilot";
import { registerInvitationRoutes } from "./invitations";
import { registerToolStateRoutes } from "./toolState";
import { registerRetentionRoutes } from "./retention";
import { registerLocalBackupRoutes } from "./localBackup";

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Awaited so the optional OIDC/SAML SSO routes finish registering BEFORE
  // anything else claims the /api surface. Un-awaited (the old fire-and-forget
  // behavior) they attached after the /api catch-all 404 below and were
  // unreachable. Mounting them here also deliberately places the IdP
  // callback endpoints ahead of csrfProtection: the SAML callback is a POST
  // from the IdP that can't carry our CSRF token — authenticity comes from
  // the signed assertion / OIDC state parameter instead.
  await setupAuth(app);
  app.use("/api", csrfProtection);

  // Task #292 — healthcare-grade session lifetime policy (idle + absolute
  // expiry). Mounted after setupAuth (needs req.isAuthenticated / req.session)
  // and BEFORE every route so an expired session dies before any handler —
  // including the public auth routes (an expired session hitting
  // /api/auth/me must come back 401, not linger).
  app.use(sessionPolicy);

  // Fail-closed auth gate for the whole /api surface (threat_model G1).
  // Mounted BEFORE authRoutes and every feature route so any /api handler
  // not on PUBLIC_API_ALLOWLIST requires a valid session by default —
  // including the non-public auth routes themselves (/api/auth/users,
  // /api/auth/heartbeat), which previously mounted ahead of the gate and
  // bypassed it. The public auth endpoints (login/logout/bootstrap/me/
  // sso-providers) are on PUBLIC_API_ALLOWLIST, so mounting the gate first
  // does not change their behavior. NOTE (user decision 2026-08-14): the
  // shared-password gate is NOT enforced here — it guards only the download
  // routes via requireGate. See server/middleware/apiAuthGate.ts.
  app.use(apiAuthGate);

  app.use(authRoutes);

  registerUploadRoutes(app);

  // Task #279 — invite links. The two public endpoints (token status/accept)
  // pass the gate via PUBLIC_API_ALLOWLIST; the admin surface is gated +
  // requireAuth + requireRole("admin").
  registerInvitationRoutes(app);

  // Task #286 — per-user tool-state persistence. NOT on PUBLIC_API_ALLOWLIST:
  // the fail-closed gate (G1) requires a session; userKey derives from it.
  registerToolStateRoutes(app);

  registerDownloadRoutes(app);
  registerAiChatRoutes(app);
  registerJobRoutes(app);
  registerAutopilotRoutes(app);
  registerTranslationReportRoutes(app);
  registerFidelityReportRoutes(app);
  // Task #498 — /api/data-location/* uses its own literal prefix (same
  // dynamic-segment dodge as /api/fidelity/*); the per-job GET nests under
  // /api/jobs/:id like qvd-inventory.
  registerDataLocationRoutes(app);
  // Task #499 — /api/pilot-coverage/* (own literal prefix, same trap-dodge).
  registerPilotCoverageRoutes(app);
  registerLandingRequirementsRoutes(app);
  registerPunchListRoutes(app);
  registerDataSourceRoutes(app);
  registerExpressionRoutes(app);
  registerMigrationRoutes(app);
  registerAnalysisRoutes(app);
  registerGovernanceRoutes(app);
  registerAdminRoutes(app);
  // Admin-only support export (single-JSON diagnostic bundle). Covered by the
  // fail-closed gate + requireRole("admin") + the /api/admin rate limiter.
  registerDiagnosticsRoutes(app);
  registerAiSettingsRoutes(app);
  registerAuthSettingsRoutes(app);
  registerRetentionRoutes(app);
  registerLocalBackupRoutes(app);
  registerAiGovernanceRoutes(app);
  registerWorkerRoutes(app);
  registerSidecarStatusRoutes(app);
  registerAuditRoutes(app);
  registerGateRoutes(app);
  // Task #135 — register lineage routes BEFORE the main qvd-registry
  // routes so the literal admin paths (e.g. PUT /nprinting-credentials,
  // PUT /materialized, PUT /parquet-sidecar-config) are not shadowed by
  // qvdRegistry's `PUT/DELETE /api/admin/qvd-registry/:id` dynamic
  // segment. Express picks the first matching route.
  registerQvdLineageRoutes(app);
  registerQvdSupplyChainRoutes(app);
  registerQvdCollisionRoutes(app);
  registerQvdInventoryRoutes(app);
  registerQvdRegistryRoutes(app);
  // Task #469 — Fabric data movement lives on its own literal prefix
  // (/api/admin/fabric-movement), so ordering vs qvdRegistry is not
  // load-bearing; registered adjacent because it is registry-derived.
  registerFabricMovementRoutes(app);
  registerFabricMovementSummaryRoutes(app);
  registerConnectionReadinessRoutes(app);
  registerWatcherIngestRoute(app);
  registerAiSuggestionRoutes(app);
  registerBrandingRoutes(app);
  registerMeasureNamingRoutes(app);
  registerAdDomainRoutes(app);
  registerPostprocessRoutes(app);
  registerVisualFidelityRoutes(app);
  registerConversionApprovalRoutes(app);
  registerUserScopeRoutes(app);
  registerMeasureFidelitySettingsRoutes(app);
  registerIncrementalRefreshRoutes(app);
  registerStorageModeRoutes(app);
  registerMeteringRoutes(app);
  registerGroupRoleMappingRoutes(app);
  registerReadinessRoutes(app);
  registerAnalyticsRoutes(app);
  registerWave9Routes(app);
  registerWave10Routes(app);
  registerWave11Routes(app);
  registerWave12Routes(app);
  registerWave13Routes(app);
  registerWave14Routes(app);
  registerWave15Routes(app);
  registerWave16Routes(app);
  registerWave17Routes(app);
  registerWave18Routes(app);

  app.all(/^\/api\/.*/, (req, res) => {
    res.status(404).json({ error: "Not found", method: req.method, path: req.path });
  });

  app.use(errorHandler);

  return httpServer;
}
