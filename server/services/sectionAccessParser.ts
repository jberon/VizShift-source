/**
 * Qlik Section Access script → `SectionAccessRule` parser.
 *
 * Turns a pasted Qlik load script into the persisted/display model
 * (`InsertSectionAccessRule`) that the Security Converter table shows and
 * that `sectionAccessTranslator.ts` later converts to Power BI RLS DAX.
 *
 * This is a PURE function (no DB, no I/O) so it can be unit-tested in
 * isolation; the route handler wraps it with Zod validation + persistence.
 *
 * Honesty policy (Section Access → PHI row access): a plausible-but-wrong
 * or silent-success result is worse than an honest failure. So this parser:
 *   - extracts ONE rule per INLINE data row (not one per LOAD statement),
 *   - reads the access level from each row's ACCESS *value* (ADMIN vs USER),
 *     not from column presence,
 *   - pulls the real user/group/NT and reduction values out of the row
 *     (never emits `extracted_user` / `extracted_group` placeholders),
 *   - reports honestly when nothing can be extracted (no Section Access
 *     block, or the values live in an external `FROM`/`RESIDENT` source)
 *     rather than fabricating a rule.
 *
 * Mapping contract (matches `sectionAccessTranslator.ts`, which keys ADMIN
 * off `accessField === "ADMIN"` — the schema enum has no `admin` value):
 *   - ACCESS = ADMIN            → accessType "user",  accessField "ADMIN"
 *   - USER row w/ USERID        → accessType "userid", accessField = USERID col
 *   - USER row w/ NTNAME        → accessType "ntname", accessField = NTNAME col
 *   - USER row w/ GROUP         → accessType "group",  accessField = GROUP col
 *   - no identity, has reduction→ accessType "reduction" (fact-pinned value)
 *   - no identity, only OMIT    → accessType "omit"
 * In every case the identity value goes to `accessValue`, reduction column
 * NAMES go to `reductionFields`, OMIT column values go to `omitFields`, and
 * the raw header+row plus the per-row values are preserved in
 * `originalScript` / `notes` so nothing is silently dropped.
 */
import type { InsertSectionAccessRule, SectionAccessType } from "@shared/schema";

/** Qlik Section Access system columns (everything else is a reduction field). */
const SYSTEM_COLUMNS = new Set([
  "ACCESS",
  "USERID",
  "PASSWORD",
  "SERIAL",
  "NTNAME",
  "GROUP",
  "OMIT",
]);

/** Upper limit on rows we persist from a single paste (abuse / paste-bomb guard). */
export const MAX_PARSED_RULES = 1000;

export interface ParsedSectionAccess {
  /** Rules ready to validate + persist, in source order. */
  rules: InsertSectionAccessRule[];
  /** Operator-facing, honest notes about what was / wasn't parsed. */
  warnings: string[];
  /** True when at least one `Section Access;` block was found. */
  blockFound: boolean;
  /** How many `LOAD ... INLINE [...]` tables were found across all blocks. */
  inlineTablesFound: number;
  /** How many external (`FROM` / `RESIDENT`) loads were found in a block. */
  externalLoadsFound: number;
  /** Total INLINE data rows seen (excluding the header line). */
  dataRowsSeen: number;
  /** Data rows that carried no extractable grant and were skipped (honest). */
  skippedRows: number;
}

/**
 * Split a single INLINE line on commas, honoring `'...'` / `"..."` quoting
 * and stripping the surrounding quotes. Qlik INLINE tables default to a comma
 * field delimiter; values commonly contain backslashes (`DOMAIN\user`), which
 * pass through verbatim.
 */
function splitInlineLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Strip `//` line comments and `/* *\/` block comments from a script fragment. */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/**
 * Extract the body of every `Section Access;` block — the text between a
 * `Section Access;` statement and the following `Section Application;` (or end
 * of script). Case-insensitive; supports multiple blocks.
 */
function extractSectionAccessBlocks(script: string): string[] {
  const blocks: string[] = [];
  const startRe = /section\s+access\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = startRe.exec(script)) !== null) {
    const rest = script.slice(m.index + m[0].length);
    const endM = /section\s+application\s*;/i.exec(rest);
    blocks.push(endM ? rest.slice(0, endM.index) : rest);
  }
  return blocks;
}

/** Parse one INLINE table body (header line + data lines) into rows. */
function parseInlineTable(body: string): { header: string[]; rows: string[][]; headerLine: string } {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return { header: [], rows: [], headerLine: "" };
  const headerLine = lines[0];
  const header = splitInlineLine(headerLine).filter((h) => h.length > 0);
  const rows = lines.slice(1).map((l) => splitInlineLine(l));
  return { header, rows, headerLine };
}

/**
 * Build a single `InsertSectionAccessRule` from one parsed INLINE row, or
 * `null` when the row carries nothing extractable (skipped, not fabricated).
 */
function buildRule(
  header: string[],
  values: string[],
  headerLine: string,
  rowLine: string,
): InsertSectionAccessRule | null {
  const cell = new Map<string, string>(); // UPPER(col) -> value
  const original = new Map<string, string>(); // UPPER(col) -> original col name
  header.forEach((h, i) => {
    const key = h.toUpperCase();
    cell.set(key, (values[i] ?? "").trim());
    original.set(key, h);
  });

  const accessLevel = (cell.get("ACCESS") ?? "").toUpperCase(); // ADMIN | USER | ""
  const isAdmin = accessLevel === "ADMIN";

  // Reduction fields = non-system columns with a meaningful value in this row.
  // `*` is Qlik's "all values / no reduction" marker, so it is not a reduction.
  const reductionFields: string[] = [];
  const reductionPairs: string[] = [];
  for (const h of header) {
    if (SYSTEM_COLUMNS.has(h.toUpperCase())) continue;
    const v = (cell.get(h.toUpperCase()) ?? "").trim();
    if (v && v !== "*") {
      reductionFields.push(h); // preserve original casing — it is a model field name
      reductionPairs.push(`${h}=${v}`);
    }
  }

  const omitVal = (cell.get("OMIT") ?? "").trim();
  const omitFields = omitVal && omitVal !== "*" ? [omitVal] : [];

  const userid = (cell.get("USERID") ?? "").trim();
  const ntname = (cell.get("NTNAME") ?? "").trim();
  const group = (cell.get("GROUP") ?? "").trim();
  const identity = userid
    ? { type: "userid" as const, field: original.get("USERID")!, value: userid }
    : ntname
      ? { type: "ntname" as const, field: original.get("NTNAME")!, value: ntname }
      : group
        ? { type: "group" as const, field: original.get("GROUP")!, value: group }
        : null;

  let accessType: SectionAccessType;
  let accessField: string;
  let accessValue: string | null;

  if (isAdmin) {
    // ADMIN is documentation-only in the translator, keyed off accessField.
    accessType = "user";
    accessField = "ADMIN";
    accessValue = identity?.value ?? null;
  } else if (identity) {
    accessType = identity.type;
    accessField = identity.field;
    accessValue = identity.value;
  } else if (reductionFields.length > 0) {
    // Pure reduction row (e.g. `ACCESS, REGION` with no user column): pin the
    // first field's value so the translator can emit a fact-anchored filter.
    accessType = "reduction";
    accessField = reductionFields[0];
    accessValue = (cell.get(reductionFields[0].toUpperCase()) ?? "").trim() || null;
  } else if (omitFields.length > 0) {
    accessType = "omit";
    accessField = "OMIT";
    accessValue = null;
  } else {
    return null; // no ACCESS-level identity/reduction/omit — nothing to extract
  }

  const noteParts: string[] = [];
  if (accessLevel) noteParts.push(`ACCESS=${accessLevel}`);
  if (reductionPairs.length) noteParts.push(`reductions: ${reductionPairs.join(", ")}`);
  if (omitFields.length) noteParts.push(`omit: ${omitFields.join(", ")}`);

  return {
    jobId: null,
    accessType,
    accessField,
    accessValue: accessValue || null,
    reductionFields: reductionFields.length ? reductionFields : null,
    omitFields: omitFields.length ? omitFields : null,
    originalScript: `${headerLine}\n${rowLine}`,
    isActive: 1,
    notes: noteParts.length
      ? `Parsed from Section Access (${noteParts.join("; ")})`
      : "Parsed from Section Access",
  };
}

/**
 * Parse a Qlik load script into Section Access rules. Never throws for
 * ordinary "can't extract" cases — it returns an empty `rules` array with
 * honest `warnings` instead, so the caller can surface a specific message
 * rather than a false success.
 */
export function parseSectionAccessScript(script: string): ParsedSectionAccess {
  const result: ParsedSectionAccess = {
    rules: [],
    warnings: [],
    blockFound: false,
    inlineTablesFound: 0,
    externalLoadsFound: 0,
    dataRowsSeen: 0,
    skippedRows: 0,
  };

  const clean = stripComments(script ?? "");
  const blocks = extractSectionAccessBlocks(clean);
  if (blocks.length === 0) {
    result.warnings.push(
      "No 'Section Access;' block was found in the script. Paste the section that starts with `Section Access;` (and ends before `Section Application;`).",
    );
    return result;
  }
  result.blockFound = true;

  const inlineRe = /\bload\b[\s\S]*?\binline\s*\[([\s\S]*?)\]/gi;

  for (const block of blocks) {
    let sawInlineHere = false;
    let im: RegExpExecArray | null;
    inlineRe.lastIndex = 0;
    while ((im = inlineRe.exec(block)) !== null) {
      sawInlineHere = true;
      result.inlineTablesFound += 1;
      const { header, rows, headerLine } = parseInlineTable(im[1]);
      if (header.length === 0) continue;
      // Raw row text lines (minus the header) preserved for originalScript fidelity.
      const dataLines = im[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .slice(1);
      rows.forEach((values, idx) => {
        result.dataRowsSeen += 1;
        const rule = buildRule(header, values, headerLine, dataLines[idx] ?? values.join(", "));
        if (rule) result.rules.push(rule);
        else result.skippedRows += 1;
      });
    }

    // Detect external loads (values not present in the pasted script).
    const withoutInline = block.replace(inlineRe, " ");
    if (/\bload\b[\s\S]*?\bfrom\b/i.test(withoutInline) || /\bresident\b/i.test(withoutInline)) {
      result.externalLoadsFound += 1;
      if (!sawInlineHere) {
        result.warnings.push(
          "Section Access is loaded from an external source (FROM/RESIDENT), so the actual access values are not in the pasted script. Add rules manually, or paste the resolved INLINE values.",
        );
      }
    }
  }

  if (result.rules.length > MAX_PARSED_RULES) {
    result.warnings.push(
      `Parsed ${result.rules.length} rows; only the first ${MAX_PARSED_RULES} were kept. Split very large Section Access tables into smaller pastes.`,
    );
    result.rules = result.rules.slice(0, MAX_PARSED_RULES);
  }

  if (result.rules.length === 0 && result.warnings.length === 0) {
    result.warnings.push(
      result.inlineTablesFound > 0
        ? "A Section Access block was found but no access rows could be extracted from its INLINE table. Check that each row has an ACCESS value plus a USERID/NTNAME/GROUP or reduction column."
        : "A Section Access block was found but it contained no INLINE table to extract rules from.",
    );
  }

  if (result.skippedRows > 0) {
    result.warnings.push(
      `${result.skippedRows} row(s) were skipped because they carried no ACCESS identity, reduction, or OMIT value.`,
    );
  }

  return result;
}
