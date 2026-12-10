/**
 * One-time carry-over of pre-rename (QlikShift-era, before 2026-08-20)
 * browser state. The rename changed every localStorage key; without this an
 * upgrading evaluator's browser silently forgets favorites, notification
 * history, recently-viewed pages, tour progress, and dismissed banners.
 *
 * Contract (deliberately defensive):
 *   - NEVER overwrites an existing VizShift key — post-rename state wins,
 *     even over a valid legacy value.
 *   - Validates the legacy value before adopting it; garbage is discarded.
 *   - Removes the legacy key afterwards in every handled case, so the
 *     import is genuinely one-time (clearing the new key later can never
 *     resurrect pre-rename state).
 *   - Swallows storage failures (private mode, quota) — carry-over is a
 *     courtesy, never a crash.
 *
 * Call sites run this immediately before their first read of the new key
 * (lazy state initializers / effects), so repeated calls are harmless: after
 * the first pass the legacy key is gone.
 */

export function adoptLegacyLocalStorageKey(
  newKey: string,
  legacyKey: string,
  isValid: (raw: string) => boolean,
): void {
  try {
    const legacy = localStorage.getItem(legacyKey);
    if (legacy === null) return;
    if (localStorage.getItem(newKey) === null && safeIsValid(isValid, legacy)) {
      localStorage.setItem(newKey, legacy);
    }
    localStorage.removeItem(legacyKey);
  } catch {
    // localStorage unavailable or full — nothing to carry over.
  }
}

function safeIsValid(isValid: (raw: string) => boolean, raw: string): boolean {
  try {
    return isValid(raw);
  } catch {
    return false;
  }
}

/** Validator factory: raw parses as a JSON array whose elements all pass `element`. */
export function jsonArrayOf(
  element: (el: unknown) => boolean,
): (raw: string) => boolean {
  return (raw) => {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.every(element);
    } catch {
      return false;
    }
  };
}

/** Validator: a plain non-negative integer string (e.g. Date.now(), step index). */
export function isIntegerString(raw: string): boolean {
  return /^\d+$/.test(raw);
}
