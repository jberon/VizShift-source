import type { NextFunction, Request, Response } from "express";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

type Environment = NodeJS.ProcessEnv;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RELEASE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const HOSTED_MARKERS = [
  "REPLIT_DEPLOYMENT",
  "REPLIT_DOMAINS",
  "REPL_ID",
  "DEPLOYMENT_ID",
  "KUBERNETES_SERVICE_HOST",
] as const;

export function isLoopbackHost(host: string | undefined): boolean {
  return host === "127.0.0.1" || host === "::1";
}

function hasHostedMarker(env: Environment): boolean {
  return (
    env.PORTAL_ONLY === "true" ||
    HOSTED_MARKERS.some((name) => Boolean(env[name]?.trim()))
  );
}

/**
 * Deliberately positive desktop identification. In particular, SQLite by
 * itself is never evidence that a process is private or desktop-bound.
 */
export function isDesktopMode(env: Environment = process.env): boolean {
  return (
    env.VIZSHIFT_DESKTOP === "1" &&
    env.NODE_ENV === "production" &&
    env.DB_PROVIDER?.trim().toLowerCase() === "sqlite" &&
    isLoopbackHost(env.HOST) &&
    !hasHostedMarker(env)
  );
}

export interface DesktopPaths {
  data: string;
  storage: string;
  backups: string;
}

export function desktopPaths(env: Environment = process.env): DesktopPaths {
  const data = env.VIZSHIFT_DATA_DIR?.trim() ?? "";
  const storage = env.LOCAL_STORAGE_DIR?.trim() ?? "";
  if (!isAbsolute(data) || !isAbsolute(storage)) {
    throw new Error("Desktop data and storage directories must be absolute");
  }
  return { data: resolve(data), storage: resolve(storage), backups: resolve(data, "backups") };
}

export function assertDesktopConfiguration(env: Environment = process.env): void {
  if (env.VIZSHIFT_DESKTOP !== "1") return;
  if (!isDesktopMode(env)) {
    throw new Error(
      "Refusing unsafe desktop configuration: production SQLite, an explicit loopback HOST, and no hosted/portal markers are required",
    );
  }
  if (!UUID.test(env.VIZSHIFT_DESKTOP_INSTANCE_ID ?? "") ||
      !UUID.test(env.VIZSHIFT_DESKTOP_WORKSPACE_ID ?? "")) {
    throw new Error("Refusing desktop configuration with invalid instance/workspace identifiers");
  }
  if ((env.STORAGE_DRIVER ?? "local").toLowerCase() !== "local") {
    throw new Error("Packaged desktop mode requires local storage");
  }
  const paths = desktopPaths(env);
  const sqlitePath = env.SQLITE_DB_PATH?.trim() ?? "";
  if (!isAbsolute(sqlitePath)) {
    throw new Error("Packaged desktop mode requires an absolute SQLITE_DB_PATH");
  }
  const db = resolve(sqlitePath);
  if (db === paths.data || (!db.startsWith(`${paths.data}/`) && !db.startsWith(`${paths.data}\\`))) {
    throw new Error("Packaged desktop database must be inside VIZSHIFT_DATA_DIR");
  }
  if (paths.storage === paths.data ||
      (!paths.storage.startsWith(`${paths.data}/`) && !paths.storage.startsWith(`${paths.data}\\`))) {
    throw new Error("Packaged desktop storage must be inside VIZSHIFT_DATA_DIR");
  }
  // A packaged production build must carry immutable release identity.
  readReleaseInfo(env);
}

export interface ReleaseInfo {
  version: string;
  revision: string | null;
}

export function readReleaseInfo(env: Environment = process.env): ReleaseInfo {
  const manifest = resolve(process.cwd(), "release.json");
  if (existsSync(manifest)) {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(manifest, "utf8"));
    } catch {
      throw new Error("Invalid release manifest");
    }
    const record = value as Record<string, unknown>;
    if (
      !record ||
      typeof record !== "object" ||
      typeof record.version !== "string" ||
      !RELEASE_VALUE.test(record.version) ||
      !(
        record.revision === undefined ||
        record.revision === null ||
        (typeof record.revision === "string" && RELEASE_VALUE.test(record.revision))
      )
    ) {
      throw new Error("Invalid release manifest");
    }
    return {
      version: record.version,
      revision: typeof record.revision === "string" ? record.revision : null,
    };
  }
  if (env.NODE_ENV !== "production") {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as {
      version?: unknown;
    };
    if (typeof pkg.version === "string" && RELEASE_VALUE.test(pkg.version)) {
      return { version: pkg.version, revision: null };
    }
  }
  throw new Error("A validated release.json is required in packaged production");
}

export function isLoopbackPeer(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase().split("%", 1)[0];
  if (normalized === "::1") return true;
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  const octets = ipv4.split(".");
  return octets.length === 4 &&
    octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255) &&
    Number(octets[0]) === 127;
}

function validDesktopAuthority(req: Request, env: Environment): boolean {
  const configuredHost = env.HOST!;
  const port = env.PORT || "5000";
  const authority = configuredHost === "::1" ? `[::1]:${port}` : `${configuredHost}:${port}`;
  const host = req.headers.host;
  if (typeof host !== "string" || host.toLowerCase() !== authority.toLowerCase()) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && (
    typeof origin !== "string" ||
    origin.toLowerCase() !== `http://${authority}`.toLowerCase()
  )) return false;
  const fetchSite = req.headers["sec-fetch-site"];
  return fetchSite !== "cross-site";
}

/** DNS-rebinding/cross-origin boundary for every request in packaged mode. */
export function desktopRequestDefense(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isDesktopMode()) return next();
  if (!isLoopbackPeer(req.socket.remoteAddress) || !validDesktopAuthority(req, process.env)) {
    res.status(403).json({ error: "Desktop request rejected" });
    return;
  }
  next();
}