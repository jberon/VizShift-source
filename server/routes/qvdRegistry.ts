import type { Express } from "express";
import {
  registerQvdRegistryCoreRoutes,
  registerQvdRegistryRootRoutes,
} from "./qvdRegistry/core";
import { registerQvdRegistryOperationRoutes } from "./qvdRegistry/operations";
import { registerQvdRegistrySuggestionRoutes } from "./qvdRegistry/suggestions";

export { redactSecretsFromText } from "./qvdRegistry/shared";

export function registerQvdRegistryRoutes(app: Express): void {
  registerQvdRegistryRootRoutes(app);
  registerQvdRegistryOperationRoutes(app);
  registerQvdRegistryCoreRoutes(app);
  registerQvdRegistrySuggestionRoutes(app);
}