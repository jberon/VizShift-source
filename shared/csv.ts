/**
 * The ONE CSV field escaper for every CSV export in the product — server
 * download routes, background workers, and client-side "Export CSV" buttons
 * alike. Importable from both sides as `@shared/csv` (or `./csv` within
 * `shared/`).
 *
 * Two layers of defense, applied in order:
 *
 *  1. Spreadsheet formula-injection neutralization. Excel and Google Sheets
 *     execute cells that BEGIN with `=`, `+`, `-`, or `@` (or a tab / CR that
 *     hides one of those) as formulas, so registry text, driver strings, or
 *     any user-supplied value could execute on an analyst's machine when the
 *     export is opened. A leading apostrophe makes the cell literal text
 *     (the OWASP-recommended mitigation).
 *
 *  2. RFC 4180 quoting. Cells containing quotes, commas, CR, or LF are
 *     wrapped in double quotes with inner quotes doubled.
 *
 * Values are stringified first, so a negative number renders as `'-12.3`
 * (text, not a formula). No current export emits negative numbers, and a
 * poisoned "number-looking" string must never bypass the guard, so the
 * stringify-then-neutralize order is deliberate.
 *
 * Do NOT add a local escaper next to an export: `tests/csvExportGuard.test.ts`
 * fails when a file producing `text/csv` does not route through this module,
 * and when a private csvField/csvEscape/csvCell definition reappears.
 */
export function csvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
