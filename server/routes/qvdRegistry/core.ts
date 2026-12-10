import type { Express } from "express";
import {
  registerQvdRegistryCrudCoreRoutes,
  registerQvdRegistryCrudRootRoutes,
} from "./crud";
import { registerQvdRegistryRetargetRoutes } from "./retarget";

export function registerQvdRegistryRootRoutes(app: Express): void {
  registerQvdRegistryCrudRootRoutes(app);
}

export function registerQvdRegistryCoreRoutes(app: Express): void {
  registerQvdRegistryCrudCoreRoutes(app);
  registerQvdRegistryRetargetRoutes(app);
}