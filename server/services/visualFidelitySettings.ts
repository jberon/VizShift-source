/**
 * Task #62 — Persistent visual fidelity threshold setting.
 *
 * Stored in `app_settings` under `visualFidelity.threshold` so admins
 * can tune the per-page pass/review cutoff without a redeploy. Mirrors
 * the measureNamingSettings pattern (encrypted-blob persistence, safe
 * fallback when nothing is configured / payload corrupt).
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";
import {
  VISUAL_FIDELITY_DEFAULT_THRESHOLD,
} from "@shared/schema";

export const VISUAL_FIDELITY_THRESHOLD_KEY = "visualFidelity.threshold";

export interface StoredThresholdMeta {
  /** True when an admin has saved a custom threshold. */
  configured: boolean;
  threshold: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function loadVisualFidelityThreshold(): Promise<number> {
  const meta = await loadVisualFidelityThresholdMeta();
  return meta.threshold;
}

export async function loadVisualFidelityThresholdMeta(): Promise<StoredThresholdMeta> {
  const row = await storage.getAppSetting(VISUAL_FIDELITY_THRESHOLD_KEY);
  if (!row) {
    return {
      configured: false,
      threshold: VISUAL_FIDELITY_DEFAULT_THRESHOLD,
      updatedAt: null,
      updatedBy: null,
    };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value)) as { threshold?: unknown };
    const t = typeof json.threshold === "number" ? json.threshold : NaN;
    if (!Number.isFinite(t) || t < 0 || t > 1) {
      return {
        configured: false,
        threshold: VISUAL_FIDELITY_DEFAULT_THRESHOLD,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      threshold: t,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      threshold: VISUAL_FIDELITY_DEFAULT_THRESHOLD,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveVisualFidelityThreshold(
  threshold: number,
  updatedBy: string | null,
): Promise<void> {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error("threshold must be a finite number in [0, 1]");
  }
  await storage.setAppSetting(
    VISUAL_FIDELITY_THRESHOLD_KEY,
    encryptSecret(JSON.stringify({ threshold })),
    updatedBy,
  );
}

export async function clearVisualFidelityThreshold(): Promise<void> {
  await storage.deleteAppSetting(VISUAL_FIDELITY_THRESHOLD_KEY);
}
