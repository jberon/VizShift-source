import type { Express } from "express";
import { registerProbeCredentialActionRoutes } from "./probeCredentialActions";
import {
  registerProbeCredentialDeleteRoute,
  registerProbeCredentialStoreStartRoutes,
} from "./probeCredentialStore";

/** Preserve the load-bearing GET, PUT, test, carry-over, DELETE order. */
export function registerProbeCredentialRoutes(app: Express): void {
  registerProbeCredentialStoreStartRoutes(app);
  registerProbeCredentialActionRoutes(app);
  registerProbeCredentialDeleteRoute(app);
}