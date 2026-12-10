/**
 * Sprint #9 follow-up: single source of truth for the per-request audit
 * context that gets persisted to the tamper-evident audit chain.
 *
 * Previously each route file (`workers.ts`, `jobs.ts`, `migration.ts`,
 * `admin.ts`) carried its own `getClientInfo`, and three of them only
 * captured `ipAddress`/`userAgent` — meaning every audit row from those
 * routes was written with `userId=null`/`username=null`, defeating the
 * forensic value of the chain for the most-used endpoints.
 *
 * This helper is the only definition; route files import it.
 */
import type { Request } from "express";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";

export interface ClientInfo {
  ipAddress: string;
  userAgent: string;
  userId: string | null;
  username: string | null;
}

function safeHeaderRecord(req: Request, name: string): string | null {
  try {
    const headers = (req as { headers?: unknown }).headers;
    if (!headers || typeof headers !== "object") return null;
    const value = (headers as Record<string, unknown>)[name];
    if (typeof value === "string" && value.length > 0) return value;
    if (Array.isArray(value) && typeof value[0] === "string" && value[0].length > 0) {
      return value[0];
    }
    return null;
  } catch {
    return null;
  }
}

function safeSocketRemoteAddress(req: Request): string | null {
  try {
    const socket = (req as { socket?: unknown }).socket;
    if (!socket || typeof socket !== "object") return null;
    const addr = (socket as { remoteAddress?: unknown }).remoteAddress;
    return typeof addr === "string" && addr.length > 0 ? addr : null;
  } catch {
    return null;
  }
}

function safeUser(req: Request): { id: string | null; username: string | null } {
  try {
    const user = (req as { user?: unknown }).user;
    if (!user || typeof user !== "object") return { id: null, username: null };
    const id = (user as { id?: unknown }).id;
    const username = (user as { username?: unknown }).username;
    return {
      id: typeof id === "string" ? id : null,
      username: typeof username === "string" ? username : null,
    };
  } catch {
    return { id: null, username: null };
  }
}

export function getClientInfo(req: Request): ClientInfo {
  // Prefer X-Forwarded-For when the app sits behind a reverse proxy /
  // load balancer (the on-prem deployment target). Fall back to req.ip
  // (which honors `app.set('trust proxy', ...)`) and finally to the raw
  // socket address. Each accessor is guarded so a partial request
  // object (e.g. test harness or internal caller passing { body })
  // cannot crash audit-context construction with a TypeError.
  const xffRaw =
    safeHeaderRecord(req, "x-forwarded-for") ?? safeReqHeader(req, "x-forwarded-for");
  const xff = xffRaw ? xffRaw.split(",")[0]?.trim() || null : null;
  const ua =
    safeHeaderRecord(req, "user-agent") ?? safeReqHeader(req, "user-agent");
  const user = safeUser(req);
  return {
    ipAddress:
      xff || safeReqIp(req) || safeSocketRemoteAddress(req) || "unknown",
    userAgent: ua || "unknown",
    userId: user.id,
    username: user.username,
  };
}
