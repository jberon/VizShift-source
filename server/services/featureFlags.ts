/**
 * Feature flags (Task #83, defaults flipped Task #105).
 *
 * Centralizes the small set of env-driven toggles the conversion pipeline
 * reads. Kept tiny on purpose — every flag costs us a code branch we have
 * to keep tested.
 *
 * **Defaults flipped in Task #105 (2026-05-10).** Tasks #82 / #84 / #85
 * each shipped V2 translators behind a flag that defaulted *off* so the
 * existing fidelity counts and golden snapshots stayed valid. With the
 * IR rewrite (#81) and four review iterations of the V2 visuals (#83
 * + 3 review-fix rounds) all merged and proven against the corpus,
 * V2 is now the production default. Operators who can't take the change
 * during a planned cutover window may pin the legacy behavior with an
 * explicit `=off` (`/false`/`0`/`no`/`disabled`).
 *
 * `PBIX_VISUALS_V2` (default **on**) — V2 visual translator: real
 * Container / Button / Map / conditional-formatting translators
 * instead of "manual rebuild required" placeholders. See
 * `docs/visual-translators.md` for the per-type coverage matrix.
 */

// Each flag is read via a *literal* `process.env.<NAME>` access so the
// secrets-provider guard test (`server/services/secrets/guard.test.ts`)
// can statically prove there is no dynamic env-key read in runtime code.
function asBoolWithDefault(raw: string | undefined, defaultValue: boolean): boolean {
  if (!raw) return defaultValue;
  const v = raw.trim().toLowerCase();
  if (v === "on" || v === "true" || v === "1" || v === "yes" || v === "enabled") return true;
  if (v === "off" || v === "false" || v === "0" || v === "no" || v === "disabled") return false;
  return defaultValue;
}

export function pbixVisualsV2Enabled(): boolean {
  return asBoolWithDefault(process.env.PBIX_VISUALS_V2, true);
}

/**
 * `PBIX_SCRIPT_V2` (Task #84, default **on** as of #105) — Power Query
 * emitter ships real M for RESIDENT / MAPPING LOAD / CONCATENATE /
 * PRECEDING LOAD / BINARY LOAD instead of `Table.FromRows({})`
 * placeholders. Pin to `=off` to recover the pre-#84 placeholder
 * behavior during a cutover window.
 */
export function pbixScriptV2Enabled(): boolean {
  return asBoolWithDefault(process.env.PBIX_SCRIPT_V2, true);
}

/**
 * `PBIX_MODEL_V2` (Task #85, default **on** as of #105) — conversion
 * pipeline runs Power BI model-extension detectors (incremental-refresh
 * partitionability, cyclic-group → Field Parameter candidates,
 * calendar-island → USERELATIONSHIP candidates) and stamps the
 * findings onto `ConversionReport.modelExtensions`. Detection-only;
 * surfaces "this fact will time out on PBI refresh" / "rebuild as
 * Field Parameter" guidance to the analyst before they download the
 * PBIX. Pin to `=off` to suppress the rebuild-guidance card in the
 * conversion report.
 */
export function pbixModelV2Enabled(): boolean {
  return asBoolWithDefault(process.env.PBIX_MODEL_V2, true);
}
