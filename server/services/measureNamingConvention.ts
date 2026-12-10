/**
 * Measure naming convention + Display Folder organizer — Task #59.
 *
 * A typical hospital Qlik dashboard has 50–200 measures. Without
 * this module each one would land in the PBIX at the top of the model
 * with the raw Qlik label as its name; analysts spent hours renaming
 * to corporate convention and dragging into Display Folders. This
 * module applies both transforms deterministically at PBIX-emit time.
 *
 * Pure module — no DB, no network, no I/O. The convention is loaded
 * elsewhere (`measureNamingSettings.ts`) and passed in here as data
 * so the renamer is trivially unit-testable and can run anywhere
 * (worker, on-demand download regen, the conversion-report preview).
 *
 * Out of scope (intentional, see Task #59): renaming columns,
 * refactoring DAX bodies to match the new model name (the formula is
 * preserved verbatim — only the model name and Display Folder change).
 */
import { z } from "zod";

// ─── Config schema ────────────────────────────────────────────────────

/**
 * Folder rule. First match wins (rules are evaluated top-to-bottom).
 * `when` keys are AND-combined within a single rule; missing keys are
 * wildcards. Empty `when` ({}) means "match every measure" — useful as
 * a final catch-all that applies `defaultFolder`.
 */
export const folderRuleSchema = z.object({
  when: z
    .object({
      sourceTable: z.string().min(1).max(200).optional(),
      prefix: z.string().min(1).max(100).optional(),
      suffix: z.string().min(1).max(100).optional(),
      tag: z.string().min(1).max(100).optional(),
    })
    .strict(),
  folder: z
    .string()
    .min(1)
    .max(200)
    // Power BI Display Folder syntax: `Parent\\Child\\Grandchild`.
    // Forward slashes are tolerated and normalized to backslashes.
    .regex(
      /^[^|<>:"?*\u0000-\u001F]+$/,
      "Folder must not contain | < > : \" ? * or control chars",
    ),
});
export type FolderRule = z.infer<typeof folderRuleSchema>;

export const measureNamingConfigSchema = z.object({
  /**
   * Naming pattern with `{TableName}` and `{MeasureName}` tokens.
   * Defaults to `{TableName}.{MeasureName}` matching the documented
   * enterprise standard. `{Prefix}` / `{Suffix}` reserved for future.
   */
  pattern: z
    .string()
    .min(1)
    .max(200)
    .default("{TableName}.{MeasureName}"),
  /** Optional prefix prepended after the pattern is rendered. */
  prefix: z.string().max(50).optional(),
  /** Optional suffix appended after the pattern is rendered. */
  suffix: z.string().max(50).optional(),
  /**
   * Folder rules in priority order. Empty list disables auto-foldering
   * (every measure lands at the top of the model).
   */
  folderRules: z.array(folderRuleSchema).max(100).default([]),
  /**
   * Folder applied when no rule matches. Empty string / undefined =
   * top-level (no Display Folder).
   */
  defaultFolder: z.string().max(200).optional(),
  /**
   * If true, illegal Power BI characters in the rendered name are
   * stripped (default true). Disable only when you're certain the
   * upstream labels are already clean.
   */
  sanitize: z.boolean().default(true),
});
export type MeasureNamingConfig = z.infer<typeof measureNamingConfigSchema>;

/**
 * enterprise standard. Documented in `docs/measure-naming.md`.
 *
 * Pattern: `{TableName}.{MeasureName}` so analysts immediately see the
 * fact table a measure belongs to in the Power BI fields pane.
 *
 * Folder rules:
 *   - `KPI*` / `*KPI` → `01 — KPIs`            (top of the alpha-sort)
 *   - `*YTD` / `*MTD` / `*QTD` → `02 — Time intelligence`
 *   - `% *` / `*Pct` / `*Ratio` → `03 — Ratios`
 *   - `Avg*` / `Median*` → `04 — Averages`
 *   - `Count*` / `Distinct*` → `05 — Counts`
 *   - default → `99 — Other`
 */
export const DEFAULT_MEASURE_NAMING_CONVENTION: MeasureNamingConfig = {
  pattern: "{TableName}.{MeasureName}",
  folderRules: [
    { when: { prefix: "KPI" }, folder: "01 — KPIs" },
    { when: { suffix: "KPI" }, folder: "01 — KPIs" },
    { when: { suffix: "YTD" }, folder: "02 — Time intelligence" },
    { when: { suffix: "MTD" }, folder: "02 — Time intelligence" },
    { when: { suffix: "QTD" }, folder: "02 — Time intelligence" },
    { when: { prefix: "% " }, folder: "03 — Ratios" },
    { when: { suffix: "Pct" }, folder: "03 — Ratios" },
    { when: { suffix: "Ratio" }, folder: "03 — Ratios" },
    { when: { prefix: "Avg" }, folder: "04 — Averages" },
    { when: { prefix: "Median" }, folder: "04 — Averages" },
    { when: { prefix: "Count" }, folder: "05 — Counts" },
    { when: { prefix: "Distinct" }, folder: "05 — Counts" },
  ],
  defaultFolder: "99 — Other",
  sanitize: true,
};

export const DEFAULT_CONVENTION_VERSION = "enterprise-2026-05-09";

// ─── Renamer ──────────────────────────────────────────────────────────

export interface MeasureRenameInput {
  /** Source/host table the measure belongs to (e.g. the converted Qlik primary). */
  sourceTable: string;
  /** Original measure name (the Qlik label, sanitized to a valid identifier). */
  originalName: string;
  /** Optional Qlik tag list — used by the `tag` folder-rule key. */
  tags?: string[];
}

export interface MeasureOverride {
  /** Override the rendered name (skips pattern/prefix/suffix). */
  name?: string;
  /** Override the Display Folder (skips folder rules). Empty string = top-level. */
  displayFolder?: string;
}

export type RenameSource = "convention" | "override" | "default";

export interface MeasureRenameResult {
  /** Final model name written into `DataModelSchema`. */
  name: string;
  /** Final Display Folder. Undefined = top-level. */
  displayFolder?: string;
  /** Where the name came from. `default` means no convention applied (passthrough). */
  source: RenameSource;
  /** Human-readable note for audit / report display (`reason: prefix:KPI matched`). */
  reason?: string;
}

/**
 * Power BI rejects measure names containing `.` only in some surfaces;
 * however `{TableName}.{MeasureName}` is the documented enterprise
 * convention and Power BI Desktop accepts it (the `.` is stored
 * verbatim in `DataModelSchema.measures[].name`). We strip a small set
 * of characters that ARE always rejected: `[ ] " ' \r \n \t` and any
 * unicode control. Everything else (including spaces, dots, hyphens,
 * unicode letters) is preserved.
 */
const REJECTED_NAME_CHARS = /[\[\]"'\r\n\t\u0000-\u001F]/g;

function sanitizeName(name: string): string {
  return name.replace(REJECTED_NAME_CHARS, "").trim();
}

function renderPattern(
  pattern: string,
  tokens: { TableName: string; MeasureName: string; Prefix?: string; Suffix?: string },
): string {
  return pattern.replace(/\{(TableName|MeasureName|Prefix|Suffix)\}/g, (_, key: string) => {
    const v = tokens[key as keyof typeof tokens];
    return v == null ? "" : v;
  });
}

/**
 * Test a single folder rule against a measure. Returns the matched key
 * (`prefix`/`suffix`/`sourceTable`/`tag`) so the audit/report can show
 * "matched on prefix=Count".
 */
function evaluateFolderRule(
  rule: FolderRule,
  input: MeasureRenameInput,
): { matched: true; key: string; value: string } | { matched: false } {
  const w = rule.when;
  // Empty `when` matches everything (catch-all).
  const keys = Object.keys(w);
  if (keys.length === 0) return { matched: true, key: "*", value: "*" };

  const name = input.originalName;
  if (w.sourceTable && w.sourceTable !== input.sourceTable) return { matched: false };
  if (w.prefix && !name.startsWith(w.prefix)) return { matched: false };
  if (w.suffix && !name.endsWith(w.suffix)) return { matched: false };
  if (w.tag && !(input.tags ?? []).includes(w.tag)) return { matched: false };

  // Report the most-specific key for the audit reason. Priority:
  // tag > prefix > suffix > sourceTable.
  if (w.tag) return { matched: true, key: "tag", value: w.tag };
  if (w.prefix) return { matched: true, key: "prefix", value: w.prefix };
  if (w.suffix) return { matched: true, key: "suffix", value: w.suffix };
  if (w.sourceTable)
    return { matched: true, key: "sourceTable", value: w.sourceTable };
  return { matched: true, key: "*", value: "*" };
}

function normalizeFolder(folder: string | undefined): string | undefined {
  if (!folder) return undefined;
  // PBI uses backslash separators; tolerate forward slashes. Strip
  // characters Power BI rejects in Display Folder values (mirrors
  // the regex used to validate config-side folder rules).
  const normalized = folder
    .replace(/\//g, "\\")
    .replace(/[|<>:"?*\u0000-\u001F]/g, "")
    .trim();
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Apply convention + override to one measure. Pure function — given
 * the same inputs returns the same outputs every time. Caller decides
 * how/when to call it (PBIX emit, on-demand preview, override UI).
 */
export function applyMeasureConvention(
  input: MeasureRenameInput,
  config: MeasureNamingConfig | null,
  override?: MeasureOverride,
): MeasureRenameResult {
  // An override of EITHER name or displayFolder counts as analyst
  // correction → `source:"override"` so the UI badge reflects it.
  const hasNameOverride = !!(override?.name && override.name.trim());
  const hasFolderOverride = override?.displayFolder !== undefined;
  const hasAnyOverride = hasNameOverride || hasFolderOverride;

  if (hasNameOverride) {
    const name = config?.sanitize === false
      ? override!.name!.trim()
      : sanitizeName(override!.name!);
    const displayFolder = hasFolderOverride
      ? normalizeFolder(override!.displayFolder)
      : applyFolder(input, config);
    return { name, displayFolder, source: "override", reason: "manual override" };
  }

  if (!config) {
    // Defensive: no convention configured at all → passthrough.
    const name = sanitizeName(input.originalName);
    if (hasFolderOverride) {
      return {
        name,
        displayFolder: normalizeFolder(override!.displayFolder),
        source: "override",
        reason: "folder override",
      };
    }
    return { name, source: "default" };
  }

  const rendered = renderPattern(config.pattern, {
    TableName: input.sourceTable,
    MeasureName: input.originalName,
    Prefix: config.prefix ?? "",
    Suffix: config.suffix ?? "",
  });
  const withAffix = `${config.prefix ?? ""}${rendered}${config.suffix ?? ""}`;
  const finalName = config.sanitize === false ? withAffix.trim() : sanitizeName(withAffix);

  // Display folder. Override wins; otherwise rules; otherwise default.
  let displayFolder: string | undefined;
  let reason: string | undefined;
  if (hasFolderOverride) {
    displayFolder = normalizeFolder(override!.displayFolder);
    reason = "folder override";
  } else {
    const folderResult = applyFolderWithReason(input, config);
    displayFolder = folderResult.folder;
    reason = folderResult.reason;
  }

  return {
    name: finalName,
    displayFolder,
    source: hasAnyOverride ? "override" : "convention",
    reason,
  };
}

function applyFolder(
  input: MeasureRenameInput,
  config: MeasureNamingConfig | null,
): string | undefined {
  if (!config) return undefined;
  return applyFolderWithReason(input, config).folder;
}

function applyFolderWithReason(
  input: MeasureRenameInput,
  config: MeasureNamingConfig,
): { folder: string | undefined; reason: string | undefined } {
  for (const rule of config.folderRules) {
    const m = evaluateFolderRule(rule, input);
    if (m.matched) {
      return {
        folder: normalizeFolder(rule.folder),
        reason: m.key === "*" ? "catch-all rule" : `${m.key}:${m.value} matched`,
      };
    }
  }
  if (config.defaultFolder) {
    return { folder: normalizeFolder(config.defaultFolder), reason: "default folder" };
  }
  return { folder: undefined, reason: undefined };
}

/**
 * Build the per-job rename plan for a list of measures. Used by both
 * the worker (stamps the result onto `report.measureNaming.applied`)
 * and `generatePBIXFile` (so the PBIX measures get the same names the
 * UI shows). Pure — same inputs always produce the same plan.
 */
export interface MeasureNamingPlanEntry extends MeasureRenameResult {
  originalName: string;
}

export function computeMeasureNamingPlan(
  measures: MeasureRenameInput[],
  config: MeasureNamingConfig | null,
  overrides?: Record<string, MeasureOverride>,
): MeasureNamingPlanEntry[] {
  return measures.map((m) => {
    const ov = overrides?.[m.originalName];
    const r = applyMeasureConvention(m, config, ov);
    return { originalName: m.originalName, ...r };
  });
}

// ─── Validation helper for the admin route ────────────────────────────

export function validateMeasureNamingConfig(input: unknown):
  | { ok: true; config: MeasureNamingConfig }
  | { ok: false; error: string } {
  const parsed = measureNamingConfigSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.join(".") || "(root)";
    return { ok: false, error: `${path}: ${issue?.message ?? "invalid"}` };
  }
  // Sanity: pattern must reference at least one of {TableName} / {MeasureName}
  // — otherwise every measure would render to the same string and PBIX would
  // reject duplicate names.
  if (
    !/\{TableName\}|\{MeasureName\}/.test(parsed.data.pattern)
  ) {
    return {
      ok: false,
      error:
        "pattern: must include at least one of {TableName} or {MeasureName} so measure names are unique.",
    };
  }
  return { ok: true, config: parsed.data };
}
