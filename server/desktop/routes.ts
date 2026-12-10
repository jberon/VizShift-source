import type { Express, Request, Response } from "express";
import { join } from "node:path";
import { requireAuth } from "../middleware/auth";
import { ping as dbPing } from "../db";
import { getStorageAdapter } from "../storage-adapter";
import { isAiConfigured } from "../services/openaiClient";
import {
  desktopPaths,
  desktopRequestDefense,
  isDesktopMode,
  readReleaseInfo,
} from "./runtime";

async function healthy(check: Promise<unknown>): Promise<boolean> {
  try {
    await Promise.race([
      check,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2_000)),
    ]);
    return true;
  } catch {
    return false;
  }
}

async function storageHealthy(): Promise<boolean> {
  try {
    const result = await Promise.race([
      getStorageAdapter().ping(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 2_000),
      ),
    ]);
    return result.ok;
  } catch {
    return false;
  }
}

export function registerDesktopRoutes(app: Express): void {
  app.get(
    "/api/desktop/status",
    (req: Request, res: Response, next) => {
      if (!isDesktopMode()) {
        res.sendStatus(404);
        return;
      }
      next();
    },
    desktopRequestDefense,
    requireAuth,
    async (_req: Request, res: Response) => {
      const paths = desktopPaths();
      const [dbHealthy, storageIsHealthy] = await Promise.all([
        healthy(dbPing()),
        storageHealthy(),
      ]);
      const release = readReleaseInfo();
      res.json({
        app: "vizshift",
        protocolVersion: 1,
        instanceId: process.env.VIZSHIFT_DESKTOP_INSTANCE_ID!,
        workspaceId: process.env.VIZSHIFT_DESKTOP_WORKSPACE_ID!,
        version: release.version,
        revision: release.revision,
        ready: dbHealthy && storageIsHealthy,
        paths: {
          data: paths.data,
          storage: paths.storage,
          backups: join(paths.data, "backups"),
        },
        privacy: {
          localOnly: true,
          aiConfigured: isAiConfigured(),
          externalConnectionsPossible: true,
        },
      });
    },
  );
}