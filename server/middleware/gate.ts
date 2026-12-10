import type { Request, Response, NextFunction } from "express";
import { getSecretSync } from "../services/secrets/provider";
import { isLocalSingleUserMode } from "./auth";

export function getSharedGatePassword(): string {
  return getSecretSync("SHARED_GATE_PASSWORD") || "vizshift";
}

// The shared-password gate is a demo/portal control for shared Replit
// deployments. A local single-user install (SQLite provider) is one
// analyst on one machine — there is nobody to gate out, so the gate is
// disabled there, loudly (logged once per boot, and readiness reporting
// reflects it). Enterprise (MSSQL) installs are unaffected.
//
// CRITICAL: "sqlite" alone does NOT mean "local install". A published
// Replit deployment also runs the sqlite provider, and it is exactly the
// shared surface this gate exists to protect — equating the two silently
// disabled the gate on the public portal and exposed /api/download/source
// to anonymous visitors (found 2026-08-14 via live prod probe). Replit
// sets REPLIT_DEPLOYMENT in published deployments; when it is present the
// gate MUST enforce, whatever the DB provider.
let localModeNoticeLogged = false;
let deploymentNoticeLogged = false;

/**
 * Two independent markers identify a shared portal surface; EITHER forces
 * enforcement, so losing one (e.g. a platform env-var rename) fails
 * toward the gate staying on rather than silently reopening the bypass:
 *  - REPLIT_DEPLOYMENT: set by the platform in published deployments
 *  - PORTAL_ONLY=true: this app's own explicit download-portal mode
 */
export function isSharedPortalSurface(): boolean {
  return !!process.env.REPLIT_DEPLOYMENT || process.env.PORTAL_ONLY === "true";
}

/** Gate bypass is ONLY for genuinely-local single-user installs. */
export function gateBypassedByLocalMode(): boolean {
  return isLocalSingleUserMode() && !isSharedPortalSurface();
}

export function isGateUnlocked(req: Request): boolean {
  if (gateBypassedByLocalMode()) return true;
  return req.session?.gatePassed === true;
}

export function requireGate(req: Request, res: Response, next: NextFunction): void {
  if (gateBypassedByLocalMode()) {
    if (!localModeNoticeLogged) {
      console.info(
        "[gate] local single-user mode — shared-password gate disabled (no shared surface to protect on an embedded single-user install)",
      );
      localModeNoticeLogged = true;
    }
    next();
    return;
  }
  if (isSharedPortalSurface() && isLocalSingleUserMode() && !deploymentNoticeLogged) {
    console.info(
      "[gate] shared portal surface — shared-password gate ENFORCED despite sqlite provider",
    );
    deploymentNoticeLogged = true;
  }
  if (isGateUnlocked(req)) {
    next();
    return;
  }
  res.status(401).json({ error: "Gate locked", code: "GATE_LOCKED" });
}
