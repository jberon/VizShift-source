/**
 * Task #137 — admin-managed AD/Entra group → role mapping.
 *
 * Until now the mapping that turns an IdP group claim into a VizShift
 * role lived only in the environment (`OIDC_ROLE_MAP_<group>=<role>`
 * and `SAML_ROLE_MAP_<group>=<role>`). That works, but the operational
 * owner of the table at the customer was undefined — there was no UI,
 * no diff history, and no way to answer "who promoted Bob to admin
 * three weeks ago?" without grepping git for env-file edits.
 *
 * This service stores an admin-managed override map in
 * `app_settings` under `groupRoleMapping.config`, AES-256-GCM encrypted
 * via `secretCrypto.ts` (matching the AD-domain / measure-naming /
 * branding pattern). At read time the merged map is `{ ...envMap,
 * ...storedMap }` so admins can either:
 *   - leave everything in env (legacy ops behavior, `configured:false`), or
 *   - layer DB overrides on top (UI-driven, `configured:true`).
 *
 * The DB-stored default role, when set, also overrides the env
 * `OIDC_DEFAULT_ROLE` / `SAML_DEFAULT_ROLE`.
 *
 * Audit: every save / clear emits `group_role_mapping_changed` with
 * a structured diff payload (`added` / `removed` / `changed` /
 * `defaultRoleBefore` / `defaultRoleAfter`) so the audit log answers
 * "what changed and by whom" without requiring the operator to read
 * two consecutive map snapshots side by side.
 */
import { z } from "zod";
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const GROUP_ROLE_MAPPING_KEY = "groupRoleMapping.config";

export const ROLES = ["admin", "analyst", "viewer"] as const;
export type Role = (typeof ROLES)[number];

const groupKeyRe = /^[^=\s\x00-\x1f]{1,255}$/;

export const groupRoleMappingConfigSchema = z
  .object({
    /** group/claim string → VizShift role. */
    map: z.record(z.string().regex(groupKeyRe), z.enum(ROLES)).default({}),
    /** When set, overrides `OIDC_DEFAULT_ROLE` / `SAML_DEFAULT_ROLE`. */
    defaultRole: z.enum(ROLES).nullable().default(null),
  })
  .strict();

export type GroupRoleMappingConfig = z.infer<typeof groupRoleMappingConfigSchema>;

export interface StoredGroupRoleMappingMeta {
  /** True when an admin has saved a DB-stored mapping. False = env-only. */
  configured: boolean;
  config: GroupRoleMappingConfig;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface MergedRoleMap {
  /** Final group → role table the strategy callbacks should resolve against. */
  map: Record<string, Role>;
  /** Final default role (DB override > env > "viewer"). */
  defaultRole: Role;
  /** Sources used, for the admin UI. */
  sources: { env: Record<string, Role>; stored: Record<string, Role> };
}

/**
 * Pull every `OIDC_ROLE_MAP_*` and `SAML_ROLE_MAP_*` from process.env
 * into one map. Mirrors the existing `readOidcConfigFromEnv` /
 * `readSamlConfigFromEnv` parsing rules so behavior is identical.
 *
 * Exported for unit testing — production callers should always go
 * through `loadMergedRoleMap()` which folds env + DB together.
 */
export function readEnvRoleMap(env: NodeJS.ProcessEnv = process.env): {
  map: Record<string, Role>;
  defaultRole: Role | null;
} {
  const map: Record<string, Role> = {};
  for (const [k, v] of Object.entries(env)) {
    const m = k.match(/^(?:OIDC|SAML)_ROLE_MAP_(.+)$/);
    if (m && (v === "admin" || v === "analyst" || v === "viewer")) {
      // Last-write-wins across OIDC/SAML — matches today's behavior:
      // both protocols read disjoint env keys, but if an org sets the
      // same group in both, OIDC wins iff it's iterated last. Object
      // key order is insertion order, so this is deterministic.
      map[m[1]] = v;
    }
  }
  const oidcDefault = env.OIDC_DEFAULT_ROLE;
  const samlDefault = env.SAML_DEFAULT_ROLE;
  const defaultRole: Role | null =
    oidcDefault === "admin" || oidcDefault === "analyst" || oidcDefault === "viewer"
      ? oidcDefault
      : samlDefault === "admin" || samlDefault === "analyst" || samlDefault === "viewer"
        ? samlDefault
        : null;
  return { map, defaultRole };
}

export function validateGroupRoleMappingConfig(
  input: unknown,
):
  | { ok: true; config: GroupRoleMappingConfig }
  | { ok: false; error: string } {
  const parsed = groupRoleMappingConfigSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: `${first.path.join(".") || "config"}: ${first.message}`,
    };
  }
  return { ok: true, config: parsed.data };
}

export async function loadGroupRoleMappingMeta(): Promise<StoredGroupRoleMappingMeta> {
  const row = await storage.getAppSetting(GROUP_ROLE_MAPPING_KEY);
  if (!row) {
    return {
      configured: false,
      config: { map: {}, defaultRole: null },
      updatedAt: null,
      updatedBy: null,
    };
  }
  try {
    const parsed = JSON.parse(decryptSecret(row.value));
    const validated = validateGroupRoleMappingConfig(parsed);
    if (!validated.ok) {
      return {
        configured: false,
        config: { map: {}, defaultRole: null },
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
      config: { map: {}, defaultRole: null },
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function loadMergedRoleMap(
  env: NodeJS.ProcessEnv = process.env,
): Promise<MergedRoleMap> {
  const fromEnv = readEnvRoleMap(env);
  const meta = await loadGroupRoleMappingMeta();
  // DB overrides env on a per-key basis; whatever isn't in DB falls
  // through to env. Default role: DB override > env > "viewer".
  const merged: Record<string, Role> = { ...fromEnv.map, ...meta.config.map };
  return {
    map: merged,
    defaultRole: meta.config.defaultRole ?? fromEnv.defaultRole ?? "viewer",
    sources: { env: fromEnv.map, stored: meta.config.map },
  };
}

/**
 * Resolve a list of IdP group strings to a VizShift role using the
 * merged map. Picks the highest-privilege match (admin > analyst >
 * viewer); falls back to the merged default role.
 *
 * Pure — takes a pre-built `MergedRoleMap` so the caller can resolve
 * against either the *current* map (live login) or a *historical* map
 * reconstructed from the audit chain (forensic "what role would user
 * X have had at time T?" lookups).
 */
export function resolveRoleFromGroups(
  groups: readonly string[],
  merged: MergedRoleMap,
): { role: Role; matchedGroup: string | null } {
  const ranked: Record<Role, number> = { admin: 3, analyst: 2, viewer: 1 };
  let best: Role | null = null;
  let bestGroup: string | null = null;
  for (const g of groups) {
    const mapped = merged.map[g];
    if (mapped && (!best || ranked[mapped] > ranked[best])) {
      best = mapped;
      bestGroup = g;
    }
  }
  return { role: best ?? merged.defaultRole, matchedGroup: bestGroup };
}

/**
 * Compute a structured diff between two configs, suitable for the
 * audit `details` field. Stable output order so two identical edits
 * produce identical audit rows.
 */
export interface RoleMappingDiff {
  added: Record<string, Role>;
  removed: Record<string, Role>;
  changed: Record<string, { from: Role; to: Role }>;
  defaultRoleBefore: Role | null;
  defaultRoleAfter: Role | null;
}

export function diffMappings(
  before: GroupRoleMappingConfig,
  after: GroupRoleMappingConfig,
): RoleMappingDiff {
  const added: Record<string, Role> = {};
  const removed: Record<string, Role> = {};
  const changed: Record<string, { from: Role; to: Role }> = {};
  const allKeys = Array.from(
    new Set([...Object.keys(before.map), ...Object.keys(after.map)]),
  ).sort();
  for (const k of allKeys) {
    const b = before.map[k];
    const a = after.map[k];
    if (b === undefined && a !== undefined) added[k] = a;
    else if (a === undefined && b !== undefined) removed[k] = b;
    else if (b !== undefined && a !== undefined && b !== a) changed[k] = { from: b, to: a };
  }
  return {
    added,
    removed,
    changed,
    defaultRoleBefore: before.defaultRole,
    defaultRoleAfter: after.defaultRole,
  };
}

export async function saveGroupRoleMappingConfig(
  config: GroupRoleMappingConfig,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting(
    GROUP_ROLE_MAPPING_KEY,
    encryptSecret(JSON.stringify(config)),
    updatedBy,
  );
}

export async function clearGroupRoleMappingConfig(): Promise<void> {
  await storage.deleteAppSetting(GROUP_ROLE_MAPPING_KEY);
}
