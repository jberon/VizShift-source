/**
 * Per-org default incremental-refresh policy template (Task #132).
 *
 * Stored in `app_settings` under `incrementalRefresh.defaultPolicy`,
 * AES-256-GCM encrypted via `secretCrypto.ts` (matches the existing
 * measureNaming / aiSettings storage pattern). Operators set the
 * default once via `PUT /api/admin/incremental-refresh-defaults`; the
 * conversion pipeline uses it to seed every detected
 * incremental-refresh candidate's confirmation form. Per-job
 * overrides land on `ConversionReport.incrementalRefreshDecisions`
 * via `PUT /api/jobs/:id/incremental-refresh-decisions` and win over
 * the default at PBIX-emit time.
 */
import { z } from "zod";
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const INCREMENTAL_REFRESH_DEFAULTS_KEY = "incrementalRefresh.defaultPolicy";

export interface IncrementalRefreshDefaultPolicy {
  /** Rolling-window length in years (Microsoft "store the last N" — typical 1..10). */
  historyYears: number;
  /** Incremental window length in days (typical 1..90). */
  incrementalDays: number;
}

export const DEFAULT_POLICY: IncrementalRefreshDefaultPolicy = {
  historyYears: 5,
  incrementalDays: 30,
};

export const incrementalRefreshDefaultsSchema = z.object({
  historyYears: z.number().int().min(1).max(50),
  incrementalDays: z.number().int().min(1).max(3650),
});

export interface StoredIncrementalRefreshDefaults {
  configured: boolean;
  policy: IncrementalRefreshDefaultPolicy;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function loadIncrementalRefreshDefaults(): Promise<StoredIncrementalRefreshDefaults> {
  const row = await storage.getAppSetting(INCREMENTAL_REFRESH_DEFAULTS_KEY);
  if (!row) {
    return { configured: false, policy: DEFAULT_POLICY, updatedAt: null, updatedBy: null };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value));
    const parsed = incrementalRefreshDefaultsSchema.safeParse(json);
    if (!parsed.success) {
      return {
        configured: false,
        policy: DEFAULT_POLICY,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      policy: parsed.data,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      policy: DEFAULT_POLICY,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveIncrementalRefreshDefaults(
  policy: IncrementalRefreshDefaultPolicy,
  updatedBy: string | null,
): Promise<void> {
  const validated = incrementalRefreshDefaultsSchema.parse(policy);
  await storage.setAppSetting(
    INCREMENTAL_REFRESH_DEFAULTS_KEY,
    encryptSecret(JSON.stringify(validated)),
    updatedBy,
  );
}

export async function clearIncrementalRefreshDefaults(): Promise<void> {
  await storage.deleteAppSetting(INCREMENTAL_REFRESH_DEFAULTS_KEY);
}
