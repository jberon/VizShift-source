/**
 * Persistence for the AD domain config used by the Section Access
 * → RLS translator (Task #60).
 *
 * Stored in `app_settings` under `adDomain.config`, AES-256-GCM
 * encrypted via `secretCrypto.ts`. The config itself is not
 * strictly secret (NetBIOS prefixes are widely known internally),
 * but encryption matches the existing OpenAI / theme / measure-
 * naming pattern so a single SESSION_SECRET rotation invalidates
 * every settings blob consistently.
 *
 * Falls back to `DEFAULT_AD_DOMAIN_CONFIG` (`CORP\` +
 * `your-company.example`) when nothing is saved or the stored payload
 * fails to decrypt/parse — operators should never see a 500 when
 * the conversion pipeline asks "what's the active AD domain?".
 */
import { z } from "zod";
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";
import {
  DEFAULT_AD_DOMAIN_CONFIG,
  type AdDomainConfig,
} from "./sectionAccessTranslator";

export const AD_DOMAIN_KEY = "adDomain.config";

const NETBIOS_RE = /^[A-Za-z0-9_-]{1,15}$/;
const UPN_SUFFIX_RE = /^[A-Za-z0-9.-]{1,253}$/;

export const adDomainConfigSchema = z
  .object({
    defaultDomain: z
      .string()
      .trim()
      .min(1, "defaultDomain is required")
      .max(15, "NetBIOS names are <= 15 characters")
      .regex(NETBIOS_RE, "defaultDomain must be a valid NetBIOS name"),
    aliasMap: z
      .record(z.string().regex(NETBIOS_RE), z.string().regex(NETBIOS_RE))
      .default({}),
    upnSuffix: z
      .string()
      .trim()
      .regex(UPN_SUFFIX_RE, "upnSuffix must be a valid DNS suffix")
      .nullable()
      .default(null),
  })
  .strict();

export interface StoredAdDomainMeta {
  /** True when an admin has saved a custom config. False when the default is in effect. */
  configured: boolean;
  config: AdDomainConfig;
  updatedAt: string | null;
  updatedBy: string | null;
}

export function validateAdDomainConfig(
  input: unknown,
):
  | { ok: true; config: AdDomainConfig }
  | { ok: false; error: string } {
  const parsed = adDomainConfigSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: `${first.path.join(".") || "config"}: ${first.message}`,
    };
  }
  // Normalize alias keys to upper-case so lookups are stable.
  const aliasMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data.aliasMap)) {
    aliasMap[k.toUpperCase()] = v.toUpperCase();
  }
  return {
    ok: true,
    config: {
      defaultDomain: parsed.data.defaultDomain.toUpperCase(),
      aliasMap,
      upnSuffix: parsed.data.upnSuffix,
    },
  };
}

export async function loadAdDomainConfig(): Promise<AdDomainConfig> {
  const meta = await loadAdDomainMeta();
  return meta.config;
}

export async function loadAdDomainMeta(): Promise<StoredAdDomainMeta> {
  const row = await storage.getAppSetting(AD_DOMAIN_KEY);
  if (!row) {
    return {
      configured: false,
      config: DEFAULT_AD_DOMAIN_CONFIG,
      updatedAt: null,
      updatedBy: null,
    };
  }
  try {
    const parsed = JSON.parse(decryptSecret(row.value));
    const validated = validateAdDomainConfig(parsed);
    if (!validated.ok) {
      return {
        configured: false,
        config: DEFAULT_AD_DOMAIN_CONFIG,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      config: validated.config,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      config: DEFAULT_AD_DOMAIN_CONFIG,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveAdDomainConfig(
  config: AdDomainConfig,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting(
    AD_DOMAIN_KEY,
    encryptSecret(JSON.stringify(config)),
    updatedBy,
  );
}

export async function clearAdDomainConfig(): Promise<void> {
  await storage.deleteAppSetting(AD_DOMAIN_KEY);
}
