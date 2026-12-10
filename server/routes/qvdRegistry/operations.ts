import type { Express } from "express";
import { registerCatalogImportRoutes } from "./catalogImport";
import { registerProbeCredentialRoutes } from "./probeCredentials";
import { registerValidationRoutes } from "./validation";
import { registerDeletionRoutes } from "./deletion";

export function registerQvdRegistryOperationRoutes(app: Express): void {
  registerCatalogImportRoutes(app);
  registerProbeCredentialRoutes(app);
  registerValidationRoutes(app);
  registerDeletionRoutes(app);
}
