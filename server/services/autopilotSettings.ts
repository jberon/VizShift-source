/**
 * Auto-pilot configuration (zero-touch conversion delivery).
 *
 * Stored in `app_settings` under `autopilot.config`, AES-256-GCM encrypted via
 * `secretCrypto.ts` (matches the incrementalRefresh / measureNaming storage
 * pattern). Operators set it once via `PUT /api/admin/autopilot`; the worker
 * reads it after every completed conversion to decide whether to auto-advance a
 * zero-touch-ready job through the approval workflow.
 *
 * Deliberately conservative:
 *   - `enabled` defaults to **false** — auto-pilot is opt-in.
 *   - `target` ceiling is `submitted` | `reviewed` only. `approved` is NOT a
 *     valid ceiling: final approval is an admin/HIPAA accountability action that
 *     a machine must never perform. See `autopilot.ts`.
 */
import { z } from "zod";
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const AUTOPILOT_CONFIG_KEY = "autopilot.config";

export const autopilotTargetValues = ["submitted", "reviewed"] as const;
export type AutopilotTarget = (typeof autopilotTargetValues)[number];

export interface AutopilotConfig {
  enabled: boolean;
  target: AutopilotTarget;
}

export const DEFAULT_AUTOPILOT_CONFIG: AutopilotConfig = {
  enabled: false,
  target: "submitted",
};

export const autopilotConfigSchema = z.object({
  enabled: z.boolean(),
  target: z.enum(autopilotTargetValues),
});

export interface StoredAutopilotConfig {
  configured: boolean;
  config: AutopilotConfig;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function loadAutopilotConfig(): Promise<StoredAutopilotConfig> {
  const row = await storage.getAppSetting(AUTOPILOT_CONFIG_KEY);
  if (!row) {
    return { configured: false, config: DEFAULT_AUTOPILOT_CONFIG, updatedAt: null, updatedBy: null };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value));
    const parsed = autopilotConfigSchema.safeParse(json);
    if (!parsed.success) {
      return {
        configured: false,
        config: DEFAULT_AUTOPILOT_CONFIG,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      config: parsed.data,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      config: DEFAULT_AUTOPILOT_CONFIG,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveAutopilotConfig(
  config: AutopilotConfig,
  updatedBy: string | null,
): Promise<void> {
  const validated = autopilotConfigSchema.parse(config);
  await storage.setAppSetting(AUTOPILOT_CONFIG_KEY, encryptSecret(JSON.stringify(validated)), updatedBy);
}
