import type { Request } from "express";

export function safeReqIp(req: Request): string | null {
  try {
    const ip = (req as { ip?: unknown }).ip;
    return typeof ip === "string" && ip.length > 0 ? ip : null;
  } catch {
    return null;
  }
}

export function safeReqHeader(req: Request, name: string): string | null {
  try {
    const getter = (req as { get?: unknown }).get;
    if (typeof getter !== "function") return null;
    const value = (getter as (n: string) => unknown).call(req, name);
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function safeReqUserAgent(req: Request): string | null {
  return safeReqHeader(req, "user-agent");
}
