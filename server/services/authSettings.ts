/**
 * Task #292 — local-password-login enable/disable toggle.
 *
 * Once SSO (OIDC or SAML) is live, operators can turn off the local
 * username/password form so every sign-in goes through the IdP (MFA,
 * conditional access, central deprovisioning). Stored in `app_settings`
 * under `auth.localLogin`, AES-256-GCM encrypted via `secretCrypto.ts` to
 * match the existing settings-blob pattern (the value itself is not
 * secret).
 *
 * Resolution order and fail-safes (lockout is the catastrophic failure
 * mode here, so every ambiguous case resolves to "enabled"):
 *
 *  1. **Env override** `LOCAL_AUTH_ENABLED` (break-glass): `true` forces
 *     local login ON regardless of the DB setting — this is the documented
 *     recovery path when an IdP outage or misconfiguration locks admins
 *     out (set it in `.env`, restart, sign in locally, fix, remove).
 *     `false` forces it OFF (env-managed installs), still subject to the
 *     no-SSO fail-safe below.
 *  2. **DB setting** (`localLoginDisabled`), managed by admins via
 *     `PUT /api/admin/auth-settings`. Default: enabled.
 *  3. **No-lockout fail-safe**: if the resolved state is "disabled" but
 *     neither OIDC nor SAML is ready, local login is force-enabled with a
 *     loud warning — a config drift (IdP env vars removed, cert expired at
 *     boot) must never brick every sign-in path at once.
 *  4. **Fail-open on read errors**: if the DB read fails, local login is
 *     treated as enabled. A down DB blocks login anyway (user lookup needs
 *     it), so failing open here cannot weaken auth — it only avoids adding
 *     a second, confusing failure mode.
 */
import { z } from "zod";
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";
import { isOidcReady } from "../auth/oidc";
import { isSamlReady } from "../auth/saml";

const log = (msg: string, level: "info" | "warn" | "error" = "info") =>
  console[level === "info" ? "log" : level](`[authSettings] ${msg}`);

export const AUTH_SETTINGS_KEY = "auth.localLogin";

export const authSettingsSchema = z
  .object({
    localLoginDisabled: z.boolean(),
  })
  .strict();

export type AuthSettings = z.infer<typeof authSettingsSchema>;

export interface StoredAuthSettingsMeta {
  settings: AuthSettings;
  updatedAt: string | null;
  updatedBy: string | null;
}

const DEFAULT_AUTH_SETTINGS: AuthSettings = { localLoginDisabled: false };

/** Env override state: "enabled" | "disabled" | null (no override). */
export function localAuthEnvOverride(): "enabled" | "disabled" | null {
  const raw = process.env.LOCAL_AUTH_ENABLED;
  if (raw === undefined) return null;
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return "enabled";
  if (v === "false" || v === "0" || v === "no") return "disabled";
  // Unrecognized value: ignore rather than guess a security posture.
  log(`LOCAL_AUTH_ENABLED has unrecognized value "${raw}" — ignoring (no override)`, "warn");
  return null;
}

export async function loadAuthSettingsMeta(): Promise<StoredAuthSettingsMeta> {
  const row = await storage.getAppSetting(AUTH_SETTINGS_KEY);
  if (!row) {
    return { settings: DEFAULT_AUTH_SETTINGS, updatedAt: null, updatedBy: null };
  }
  try {
    const parsed = authSettingsSchema.safeParse(JSON.parse(decryptSecret(row.value)));
    if (!parsed.success) {
      log(`auth.localLogin setting failed validation — falling back to enabled`, "warn");
      return {
        settings: DEFAULT_AUTH_SETTINGS,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      settings: parsed.data,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    log(`auth.localLogin setting failed to decrypt/parse — falling back to enabled`, "warn");
    return {
      settings: DEFAULT_AUTH_SETTINGS,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

// app_settings.updated_by is a UNIQUEIDENTIFIER; synthetic principals from
// auth-bypass mode (e.g. "anonymous") are not GUIDs and would fail the
// INSERT with a string→uniqueidentifier conversion error. Persist those as
// NULL — the fail-closed audit row still carries the attribution.
const GUID_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export async function saveAuthSettings(
  settings: AuthSettings,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting(
    AUTH_SETTINGS_KEY,
    encryptSecret(JSON.stringify(authSettingsSchema.parse(settings))),
    updatedBy !== null && GUID_RE.test(updatedBy) ? updatedBy : null,
  );
}

/**
 * Effective answer to "may a user sign in with username/password right now?"
 * Applies the full resolution order + fail-safes documented above.
 */
export async function isLocalLoginEnabled(): Promise<boolean> {
  const override = localAuthEnvOverride();
  if (override === "enabled") return true;

  let disabled: boolean;
  if (override === "disabled") {
    disabled = true;
  } else {
    try {
      const meta = await loadAuthSettingsMeta();
      disabled = meta.settings.localLoginDisabled;
    } catch (err) {
      // Fail-OPEN: see module doc — a failed settings read must not add a
      // lockout on top of whatever is already wrong.
      log(
        `auth.localLogin read failed — failing open (local login enabled): ${err instanceof Error ? err.message : String(err)}`,
        "warn",
      );
      return true;
    }
  }

  if (!disabled) return true;

  // No-lockout fail-safe: never leave zero working sign-in paths.
  if (!isOidcReady() && !isSamlReady()) {
    log(
      "auth.localLogin is disabled but NO SSO provider is ready — force-enabling local login to prevent total lockout. Fix SSO config or clear the setting.",
      "warn",
    );
    return true;
  }
  return false;
}
