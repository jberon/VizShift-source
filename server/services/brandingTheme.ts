/**
 * Organization Power BI theme — Task #56.
 *
 * The theme JSON itself is operator-supplied (uploaded once via the
 * Branding admin page) and persisted in `app_settings` under
 * `branding.theme.config`, encrypted with the same envelope used for
 * the Qlik catalog credentials (`secretCrypto.ts`). Every conversion
 * with `useTheme=true` (the default) gets the theme injected at PBIX
 * generation time as `Report/StaticResources/SharedResources/BaseThemes/
 * <safeName>.json`, with a matching `[Content_Types].xml` Override and
 * a `themeCollection.baseTheme` reference inside `Report/Layout`'s
 * `config` blob.
 *
 * Out of scope: in-app theme designer, per-page or per-visual overrides.
 * If the operator clears the theme (DELETE), the emitter falls back to
 * the Power BI default theme — same behaviour as if Task #56 never
 * shipped.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const BRANDING_THEME_KEY = "branding.theme.config";

/** Power BI rejects names > 80 chars and disallows several characters in JSON theme `name`. */
const MAX_NAME_LEN = 80;

export interface BrandingTheme {
  /** Power BI theme display name. Rendered in Report → Themes. */
  name: string;
  /** Raw theme JSON exactly as the operator uploaded it. */
  json: Record<string, unknown>;
}

export interface ThemePreview {
  /** First N entries of `dataColors` for chart-series swatch rendering. */
  dataColors: string[];
  /** Optional background hex (theme `background` field, when present). */
  background: string | null;
  /** Optional foreground hex (theme `foreground` field, when present). */
  foreground: string | null;
}

export interface StoredBrandingThemeMeta {
  configured: true;
  name: string;
  /** Approximate byte size of the JSON, useful for the admin UI surface. */
  size: number;
  updatedAt: string | null;
  updatedBy: string | null;
  /**
   * Sanitized preview subset (Task #56). Only safe primitive fields are
   * exposed so the admin UI can render color swatches and a sample
   * chart without surfacing the full theme JSON over GET.
   */
  preview: ThemePreview;
}

/**
 * Hex-color allow-list. Keeps the GET payload free of arbitrary strings
 * the operator may have stuffed into a colour slot — protects the admin
 * UI from rendering a malformed value as inline style.
 */
const HEX_RE = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

/** Maximum swatches returned in the preview (sampling, not the full series). */
const PREVIEW_COLOR_CAP = 12;

export function buildThemePreview(json: Record<string, unknown>): ThemePreview {
  const raw = Array.isArray(json.dataColors) ? (json.dataColors as unknown[]) : [];
  const dataColors = raw
    .filter((c): c is string => typeof c === "string" && HEX_RE.test(c))
    .slice(0, PREVIEW_COLOR_CAP);
  const background = typeof json.background === "string" && HEX_RE.test(json.background)
    ? json.background
    : null;
  const foreground = typeof json.foreground === "string" && HEX_RE.test(json.foreground)
    ? json.foreground
    : null;
  return { dataColors, background, foreground };
}

/**
 * Validate and normalize a theme payload. Returns either the validated
 * `BrandingTheme` or a structured error so route handlers can return
 * 400 with a useful message.
 */
export function validateThemePayload(input: unknown):
  | { ok: true; theme: BrandingTheme }
  | { ok: false; error: string } {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Theme JSON must be an object." };
  }
  const obj = input as Record<string, unknown>;
  const rawName = obj.name;
  if (typeof rawName !== "string" || rawName.trim().length === 0) {
    return { ok: false, error: "Theme JSON must include a non-empty `name` string." };
  }
  const trimmed = rawName.trim();
  if (trimmed.length > MAX_NAME_LEN) {
    return { ok: false, error: `Theme \`name\` must be ${MAX_NAME_LEN} characters or fewer.` };
  }
  // Cap the JSON at 256 KB — Power BI accepts much larger themes in
  // theory, but anything over a quarter-megabyte for a corporate brand
  // is almost certainly garbage and would balloon every PBIX we emit.
  const serialized = JSON.stringify(obj);
  if (serialized.length > 256 * 1024) {
    return { ok: false, error: "Theme JSON exceeds 256 KB." };
  }
  return {
    ok: true,
    theme: { name: trimmed, json: { ...obj, name: trimmed } },
  };
}

/**
 * Render a safe filename for the theme part inside the PBIX zip. Power BI
 * lowercases unknown extensions and trips on URL-reserved characters in
 * part names, so we restrict to `[A-Za-z0-9._-]` and fall back to
 * `Enterprise` when the operator's name normalizes to empty.
 */
export function themePartFilename(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return `${safe || "Enterprise"}.json`;
}

/** Public part path inside the PBIX zip — used by both the emitter and the [Content_Types].xml Override. */
export function themePartPath(name: string): string {
  return `Report/StaticResources/SharedResources/BaseThemes/${themePartFilename(name)}`;
}

export async function loadBrandingTheme(): Promise<BrandingTheme | null> {
  const stored = await storage.getAppSetting(BRANDING_THEME_KEY);
  if (!stored) return null;
  try {
    const parsed = JSON.parse(decryptSecret(stored.value)) as unknown;
    const validated = validateThemePayload(parsed);
    if (!validated.ok) {
      // Stored JSON was tampered or pre-dates a stricter validator —
      // fail closed to "no theme" so a corrupted setting cannot wedge
      // every conversion. Caller-facing surfaces (admin GET) report
      // the error separately.
      return null;
    }
    return validated.theme;
  } catch {
    return null;
  }
}

export async function loadBrandingThemeMeta(): Promise<StoredBrandingThemeMeta | { configured: false; error?: string } | null> {
  const stored = await storage.getAppSetting(BRANDING_THEME_KEY);
  if (!stored) return null;
  let raw: string;
  try {
    raw = decryptSecret(stored.value);
  } catch {
    return { configured: false, error: "Stored theme could not be decrypted — re-upload." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { configured: false, error: "Stored theme is not valid JSON — re-upload." };
  }
  const validated = validateThemePayload(parsed);
  if (!validated.ok) {
    return { configured: false, error: validated.error };
  }
  return {
    configured: true,
    name: validated.theme.name,
    size: raw.length,
    updatedAt: stored.updatedAt?.toISOString() ?? null,
    updatedBy: stored.updatedBy ?? null,
    preview: buildThemePreview(validated.theme.json),
  };
}

export async function saveBrandingTheme(theme: BrandingTheme, updatedBy: string | null): Promise<void> {
  await storage.setAppSetting(
    BRANDING_THEME_KEY,
    encryptSecret(JSON.stringify(theme.json)),
    updatedBy,
  );
}

export async function clearBrandingTheme(): Promise<void> {
  await storage.deleteAppSetting(BRANDING_THEME_KEY);
}
