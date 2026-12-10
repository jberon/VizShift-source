/**
 * Qlik color expression → DAX SWITCH translator (Task #83).
 *
 * Qlik measure-level conditional formatting lives in
 * `qHyperCubeDef.qMeasures[].qDef.qAttrExprDefs[0].qExpression` (color)
 * and `[1]` (background). The expressions are full Qlik scripting
 * expressions; in the wild >80% of them follow one of three shapes:
 *
 *   1. `if(<num-cond>, <color>, <color>)`  (single threshold)
 *   2. `if(<num-cond>, <color>, if(<num-cond>, <color>, <color>))`  (chained)
 *   3. A bare color literal (`red()`, `'#FF0000'`)
 *
 * We translate those three shapes to a deterministic DAX `SWITCH(TRUE(), …)`
 * (or a literal hex string) and surface the result alongside a hex fallback
 * the caller stamps into `objects.dataPoint.fill` as a constant if the DAX
 * registration ever fails to bind.
 *
 * Anything more complex (set-analysis, alt-states, GetSelectedCount, nested
 * field comparisons, color expressions that reference *other* measures by
 * name) returns `{ ok: false, reason }` so the caller falls back to the
 * legacy annotation-only path. We are deliberately conservative: a wrong
 * color rule shipped to a clinician's dashboard is worse than no color
 * rule at all (a green "high mortality" cell would be an actual patient-
 * safety hazard).
 *
 * Important: the DAX we emit references the *parent* measure by its
 * registered model name (passed in by the caller). This works because
 * Qlik's color expression is conceptually "given the row's measure value,
 * what color should it be?" — and the parent measure is the row's value.
 * Qlik color expressions that compute a *different* aggregation than the
 * parent measure (rare in hospital Qlik corpora) fall back to the
 * annotation-only path with reason `cf_references_distinct_aggregation`.
 */

const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#FFFFFF",
  red: "#FF0000",
  green: "#00B050", // Power BI's "good" green, not pure #00FF00 (too neon for clinical UIs)
  lightgreen: "#92D050",
  darkgreen: "#006100",
  yellow: "#FFC000",
  orange: "#ED7D31",
  blue: "#4472C4",
  lightblue: "#9DC3E6",
  magenta: "#FF00FF",
  cyan: "#00FFFF",
  brown: "#A52A2A",
  gray: "#7F7F7F",
  grey: "#7F7F7F",
};

/** Comparison operator on the Qlik LHS, normalized for DAX emission. */
type Op = ">" | ">=" | "<" | "<=" | "=" | "<>";

interface ParsedCondition {
  /** Original LHS text from the Qlik expression, normalized (whitespace collapsed). */
  lhs: string;
  op: Op;
  rhs: number;
}

interface ParsedColor {
  hex: string;
}

interface IfNode {
  cond: ParsedCondition;
  thenColor: ParsedColor;
  elseBranch: IfNode | ParsedColor;
}

export interface ColorExpressionTranslation {
  ok: true;
  /** DAX expression body for the registered color measure. */
  dax: string;
  /** Hex string the caller can use as a constant fallback if rule binding fails. */
  hexFallback: string;
  /** Number of distinct branches the expression unrolled to. */
  branchCount: number;
  /** True when the expression was a bare color literal (no conditions). */
  isLiteral: boolean;
}

export interface ColorExpressionFailure {
  ok: false;
  reason:
    | "cf_unparseable"
    | "cf_no_color_branch"
    | "cf_references_distinct_aggregation"
    | "cf_too_complex";
  /** Optional human note for the analyst; surfaces in the conversion report. */
  detail?: string;
}

export type ColorExpressionResult = ColorExpressionTranslation | ColorExpressionFailure;

/**
 * Parse a Qlik color literal: `red()`, `rgb(r,g,b)`, `argb(a,r,g,b)`,
 * `'#RRGGBB'`. Returns null when the input doesn't look like a color
 * (so the caller can decide whether to surface a parse failure).
 */
function parseColor(raw: string): ParsedColor | null {
  const s = raw.trim();
  if (!s) return null;
  // Hex literal
  const hexMatch = s.match(/^['"]?#?([0-9a-fA-F]{6})['"]?$/);
  if (hexMatch) return { hex: `#${hexMatch[1].toUpperCase()}` };
  // Named color literal (`red`, `'red'`)
  const nameMatch = s.match(/^['"]?([a-zA-Z]+)['"]?$/);
  if (nameMatch) {
    const named = NAMED_COLORS[nameMatch[1].toLowerCase()];
    if (named) return { hex: named };
  }
  // `red()` / `green()` / etc.
  const fnMatch = s.match(/^([a-zA-Z]+)\s*\(\s*\)$/);
  if (fnMatch) {
    const named = NAMED_COLORS[fnMatch[1].toLowerCase()];
    if (named) return { hex: named };
  }
  // `rgb(r, g, b)` / `argb(a, r, g, b)`
  const rgbMatch = s.match(/^rgb\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgbMatch) {
    return { hex: toHex(Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])) };
  }
  const argbMatch = s.match(/^argb\s*\(\s*\d{1,3}\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (argbMatch) {
    return { hex: toHex(Number(argbMatch[1]), Number(argbMatch[2]), Number(argbMatch[3])) };
  }
  return null;
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const h = (n: number) => clamp(n).toString(16).padStart(2, "0").toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Parse an `if(cond, then, else)` Qlik expression at top level. Handles
 * arbitrarily nested else-branches. Returns null when the input doesn't
 * start with `if(` or when the parens don't balance.
 */
function parseIfExpression(raw: string): IfNode | null {
  const s = raw.trim();
  const lower = s.toLowerCase();
  if (!lower.startsWith("if(")) return null;
  // Find the matching close-paren of `if(...)` accounting for nesting.
  const args = splitTopLevelArgs(s.slice(3, findMatching(s, 2)));
  if (!args || args.length < 3) return null;
  const cond = parseCondition(args[0]);
  if (!cond) return null;
  const thenColor = parseColor(args[1]);
  if (!thenColor) return null;
  const elseRaw = args.slice(2).join(",").trim();
  const elseAsIf = parseIfExpression(elseRaw);
  if (elseAsIf) {
    return { cond, thenColor, elseBranch: elseAsIf };
  }
  const elseColor = parseColor(elseRaw);
  if (!elseColor) return null;
  return { cond, thenColor, elseBranch: elseColor };
}

/**
 * Find the index of the `)` that matches an opening `(` at position
 * `openIdx`. Returns -1 when unmatched.
 */
function findMatching(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Split a comma-delimited argument list, respecting nested parens and
 * single-quoted strings (Qlik's string literal). Returns null on
 * unbalanced input.
 */
function splitTopLevelArgs(s: string): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let inStr = false;
  let buf = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" && !inStr) inStr = true;
    else if (c === "'" && inStr) inStr = false;
    if (!inStr) {
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
      if (c === "," && depth === 0) {
        out.push(buf.trim());
        buf = "";
        continue;
      }
    }
    buf += c;
  }
  if (depth !== 0 || inStr) return null;
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/**
 * Parse the condition side of an `if(<cond>, ...)`. Accepts only the
 * shape `<lhs> <op> <num>` — the LHS is dropped and replaced by the
 * parent measure reference at DAX-emission time. Returns null for
 * anything more complex (set-analysis, AND/OR chains, two-sided
 * comparisons) so the caller falls back.
 */
function parseCondition(raw: string): ParsedCondition | null {
  const s = raw.trim();
  // Reject set-analysis / aggregation function calls / boolean conjunctions.
  // `Sum({<...>}Sales) > 0` is intentionally rejected — we don't have a
  // safe way to mirror set-analysis in DAX from a regex parser.
  if (/[{}]/.test(s)) return null;
  if (/\b(and|or|not)\b/i.test(s)) return null;
  // Exactly one comparison operator at depth 0.
  const m = s.match(/^(.+?)\s*(>=|<=|<>|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lhs = m[1].trim().replace(/\s+/g, " ");
  const op = m[2] as Op;
  const rhs = Number(m[3]);
  if (!Number.isFinite(rhs)) return null;
  return { lhs, op, rhs };
}

/**
 * Normalize a Qlik aggregation expression for cross-comparison: lowercase
 * keywords, collapse whitespace, strip outer single-quotes, drop trailing
 * semicolons. Used to validate the CF condition's LHS matches the parent
 * measure's expression — a wrong color rule on a clinician's mortality
 * KPI is a real patient-safety hazard, so any divergence is rejected.
 */
function normalizeForCompare(s: string): string {
  return s.trim().replace(/\s+/g, " ").replace(/;$/, "").toLowerCase();
}

function opToDax(op: Op): string {
  // Qlik `=` is equality; DAX uses `=` for equality in boolean context too.
  // Qlik `<>` is inequality; DAX same.
  return op;
}

function unrollBranches(node: IfNode): Array<{ cond: ParsedCondition; hex: string } | { hex: string }> {
  const out: Array<{ cond: ParsedCondition; hex: string } | { hex: string }> = [];
  let cur: IfNode | ParsedColor = node;
  while ("cond" in cur) {
    out.push({ cond: cur.cond, hex: cur.thenColor.hex });
    cur = cur.elseBranch;
  }
  out.push({ hex: cur.hex });
  return out;
}

const MAX_BRANCHES = 8;

/**
 * Translate a Qlik color expression into DAX. `parentMeasureName` is the
 * registered model-side measure name that is the row's value — the
 * condition LHS is replaced by `[parentMeasureName]` at emission time.
 */
export function translateColorExpression(opts: {
  expression: string;
  parentMeasureName: string;
  /**
   * The PARENT measure's Qlik expression (Task #83 review). When the CF's
   * condition LHS doesn't normalize-equal this, we reject with
   * `cf_references_distinct_aggregation` so we never silently translate
   * `if(Sum(OtherMetric)>5, red, green)` as if it were a rule on the
   * parent measure. Optional for backward compatibility — when omitted
   * (older callers / bare-literal expressions), the LHS check is skipped.
   */
  parentMeasureExpression?: string;
}): ColorExpressionResult {
  const expr = opts.expression?.trim();
  if (!expr) return { ok: false, reason: "cf_unparseable" };

  // Bare color literal
  const literal = parseColor(expr);
  if (literal) {
    return { ok: true, dax: `"${literal.hex}"`, hexFallback: literal.hex, branchCount: 1, isLiteral: true };
  }

  const tree = parseIfExpression(expr);
  if (!tree) return { ok: false, reason: "cf_unparseable" };

  const branches = unrollBranches(tree);
  if (branches.length > MAX_BRANCHES) return { ok: false, reason: "cf_too_complex" };

  // Task #83 review — every condition LHS must reference the SAME
  // aggregation as the parent measure, otherwise the SWITCH() we emit
  // would silently rewrite the rule against the parent's value. We only
  // perform this check when the caller passes parentMeasureExpression
  // (older translator calls in test fixtures may not).
  if (opts.parentMeasureExpression) {
    const parentNorm = normalizeForCompare(opts.parentMeasureExpression);
    for (const b of branches) {
      if (!("cond" in b)) continue;
      const lhsNorm = normalizeForCompare(b.cond.lhs);
      if (lhsNorm !== parentNorm) {
        return {
          ok: false,
          reason: "cf_references_distinct_aggregation",
          detail: `CF condition references \`${b.cond.lhs}\` but parent measure is \`${opts.parentMeasureExpression}\``,
        };
      }
    }
  }

  // Build SWITCH(TRUE(), cond1, hex1, cond2, hex2, …, defaultHex)
  const parts: string[] = ["SWITCH(", "TRUE()"];
  let defaultHex = "#FFFFFF";
  for (const b of branches) {
    if ("cond" in b) {
      parts.push(`, [${opts.parentMeasureName}] ${opToDax(b.cond.op)} ${b.cond.rhs}, "${b.hex}"`);
      defaultHex = b.hex;
    } else {
      parts.push(`, "${b.hex}"`);
      defaultHex = b.hex;
    }
  }
  parts.push(")");
  return {
    ok: true,
    dax: parts.join(""),
    hexFallback: defaultHex,
    branchCount: branches.length,
    isLiteral: false,
  };
}
