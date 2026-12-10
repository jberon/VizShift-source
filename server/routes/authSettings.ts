/**
 * Task #292 — admin endpoints for the local-password-login toggle.
 *
 *   GET /api/admin/auth-settings — current stored setting + effective state
 *                                  (env override, SSO readiness, fail-safes)
 *   PUT /api/admin/auth-settings — enable/disable local login
 *
 * Both admin-only (requireRole("admin"); the fail-closed /api gate + the
 * /api/admin adminLimiter apply automatically). Every change writes a
 * SHA-256-chained `auth_settings_changed` audit row — fail-closed: if the
 * audit write fails, the request fails (same posture as governanceAudit).
 *
 * Disabling local login is guarded by three server-side fail-safes (the UI
 * mirrors them, but the server is authoritative):
 *   1. Env override set (`LOCAL_AUTH_ENABLED`) — the DB toggle would be a
 *      no-op lie, so the request is refused with an explanation.
 *   2. No SSO provider ready — disabling would leave zero sign-in paths.
 *   3. The requesting admin is not SSO-signed-in — proof the SSO path
 *      actually works before the password fallback is turned off. Skipped
 *      when auth is bypassed (`AUTH_DISABLED`/`PORTAL_ONLY` dev/demo mode,
 *      where no real session exists to carry a login method).
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole, isAuthBypassed } from "../middleware/auth";
import { isOidcReady } from "../auth/oidc";
import { isSamlReady } from "../auth/saml";
import {
  loadAuthSettingsMeta,
  saveAuthSettings,
  isLocalLoginEnabled,
  localAuthEnvOverride,
} from "../services/authSettings";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";

const putSchema = z.object({ localLoginDisabled: z.boolean() }).strict();

async function buildStatusPayload() {
  const meta = await loadAuthSettingsMeta();
  return {
    localLoginDisabled: meta.settings.localLoginDisabled,
    effectiveLocalLoginEnabled: await isLocalLoginEnabled(),
    envOverride: localAuthEnvOverride(),
    ssoReady: { oidc: isOidcReady(), saml: isSamlReady() },
    updatedAt: meta.updatedAt,
    updatedBy: meta.updatedBy,
  };
}

export function registerAuthSettingsRoutes(app: Express): void {
  app.get(
    "/api/admin/auth-settings",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await buildStatusPayload());
    }),
  );

  app.put(
    "/api/admin/auth-settings",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = putSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Body must be exactly { localLoginDisabled: boolean }.",
          details: parsed.error.flatten(),
        });
      }
      const { localLoginDisabled } = parsed.data;

      if (localLoginDisabled) {
        const override = localAuthEnvOverride();
        if (override !== null) {
          return res.status(409).json({
            error:
              override === "enabled"
                ? "LOCAL_AUTH_ENABLED=true is set in the environment (break-glass override) — the toggle would have no effect. Remove the env var first."
                : "LOCAL_AUTH_ENABLED=false is set in the environment — local login is already env-managed. Remove the env var to manage it here.",
            code: "ENV_OVERRIDE_ACTIVE",
          });
        }
        if (!isOidcReady() && !isSamlReady()) {
          return res.status(409).json({
            error:
              "No SSO provider (OIDC or SAML) is configured and ready — disabling password sign-in would lock everyone out.",
            code: "NO_SSO_READY",
          });
        }
        const method = req.session?.loginMethod;
        if (!isAuthBypassed() && method !== "oidc" && method !== "saml") {
          return res.status(409).json({
            error:
              "Sign in via SSO (OIDC or SAML) before disabling password sign-in — this proves the SSO path works and you won't lock yourself out. If you did sign in via SSO before this policy shipped, sign out and back in once so the session records its sign-in method.",
            code: "SSO_SIGN_IN_REQUIRED",
          });
        }
      }

      const user = req.user as { id?: string; username?: string } | undefined;
      await saveAuthSettings({ localLoginDisabled }, user?.id ?? null);

      // Fail-closed audit: if this throw, asyncHandler surfaces the error and
      // the admin retries — a silent unaudited auth-policy change is worse
      // than a failed request.
      await storage.createAuditLog({
        userId: user?.id ?? undefined,
        action: "auth_settings_changed",
        details: {
          setting: "localLoginDisabled",
          value: localLoginDisabled,
          envOverride: localAuthEnvOverride(),
          ssoReady: { oidc: isOidcReady(), saml: isSamlReady() },
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });

      res.json({ ok: true, ...(await buildStatusPayload()) });
    }),
  );
}
