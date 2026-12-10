/**
 * Persistence for the measure-naming convention (Task #59).
 *
 * Stored in `app_settings` under `measureNaming.config`, AES-256-GCM
 * encrypted via `secretCrypto.ts`. Even though the convention is not
 * strictly secret, encrypting it matches the existing OpenAI + theme
 * pattern so a single SESSION_SECRET rotation invalidates every
 * settings blob consistently.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";
import {
  DEFAULT_MEASURE_NAMING_CONVENTION,
  DEFAULT_CONVENTION_VERSION,
  measureNamingConfigSchema,
  type MeasureNamingConfig,
} from "./measureNamingConvention";

export const MEASURE_NAMING_KEY = "measureNaming.config";

export interface StoredMeasureNamingMeta {
  /** True when an admin has saved a custom convention. False when the default is in effect. */
  configured: boolean;
  /** Version label for the active convention. Default is `DEFAULT_CONVENTION_VERSION`. */
  version: string;
  config: MeasureNamingConfig;
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * Load the active convention. Falls back to the default if nothing is
 * saved or the stored payload fails to decrypt/parse — operators
 * should never see a 500 when the conversion pipeline asks "what's
 * the active naming?".
 */
export async function loadMeasureNamingConfig(): Promise<MeasureNamingConfig> {
  const meta = await loadMeasureNamingMeta();
  return meta.config;
}

export async function loadMeasureNamingMeta(): Promise<StoredMeasureNamingMeta> {
  const row = await storage.getAppSetting(MEASURE_NAMING_KEY);
  if (!row) {
    return {
      configured: false,
      version: DEFAULT_CONVENTION_VERSION,
      config: DEFAULT_MEASURE_NAMING_CONVENTION,
      updatedAt: null,
      updatedBy: null,
    };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value));
    const parsed = measureNamingConfigSchema.safeParse(json);
    if (!parsed.success) {
      // Tolerate corrupt/stale payloads — fall back to default rather
      // than wedging every conversion. Operators see this as
      // `configured:false` in the GET response.
      return {
        configured: false,
        version: DEFAULT_CONVENTION_VERSION,
        config: DEFAULT_MEASURE_NAMING_CONVENTION,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      version: "custom",
      config: parsed.data,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      version: DEFAULT_CONVENTION_VERSION,
      config: DEFAULT_MEASURE_NAMING_CONVENTION,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveMeasureNamingConfig(
  config: MeasureNamingConfig,
  updatedBy: string | null,
): Promise<void> {
  const payload = JSON.stringify(config);
  await storage.setAppSetting(MEASURE_NAMING_KEY, encryptSecret(payload), updatedBy);
}

export async function clearMeasureNamingConfig(): Promise<void> {
  await storage.deleteAppSetting(MEASURE_NAMING_KEY);
}
