/**
 * Section Access → Power BI RLS translator (Task #60).
 *
 * Pure, dependency-free translator that turns one parsed
 * `SectionAccessRule` into the DAX shape Power BI's RLS engine
 * expects. The route handler in `server/routes/analysis.ts` wraps
 * this with persistence; the worker calls `translateMany(...)` to
 * stamp `ConversionReport.sectionAccessTranslation` so the
 * conversion report's Security tab can show per-role
 * translated/flagged counts without re-walking every rule.
 *
 * Patterns covered (each ref'd in the unit tests):
 *
 *   1. USER / USERID  → `USERPRINCIPALNAME() = "..."`
 *      Comma-separated user lists become `IN { "a@x", "b@x" }`.
 *
 *   2. GROUP          → `PATHCONTAINS('UserGroups'[GroupName], "...")`
 *      Multiple groups OR'd via `||`.
 *
 *   3. NTNAME         → AD-domain-aware match. The configured
 *      default prefixes `CORP\` + builds an
 *      `LOWER([NTName]) = LOWER("CORP\\jdoe")` filter so a
 *      raw NT login can be matched against a security table that
 *      already stores DOMAIN\sam-account-name. Operators can
 *      remap a Qlik NT prefix to a different on-prem domain via
 *      `AdDomainConfig.aliasMap` (e.g. `LEGACY` → `CORP`).
 *      Bare logins (no `\`) are auto-prefixed with `defaultDomain`.
 *
 *   4. ADMIN          → no DAX emitted. The role still gets
 *      created (status `documented`) so admins land in the report
 *      surface but Power BI workspace-level admin assignment is
 *      out-of-scope — see the `adminMembership` warning.
 *
 *   5. REDUCTION (multi-field) → composite `&&` filter, one
 *      branch per reduction field. Each branch is the "rows where
 *      this field matches the user's allowed values" lookup
 *      against the `UserPermissions` security table:
 *
 *        FILTER (
 *          'UserPermissions',
 *          'UserPermissions'[User] = USERPRINCIPALNAME() &&
 *          'UserPermissions'[Region] = 'Sales'[Region]
 *        )
 *
 *      The rule's `accessValue` (when set) supplies a
 *      hard-pinned constant — handy for `ACCESS = USER, USERID =
 *      jdoe, REGION = WEST` rows.
 *
 *   6. OMIT (column-level) → emitted as a synthetic role with
 *      `daxFilter = "FALSE()"` on the omitted column's *table*
 *      plus a `omittedColumns` metadata block so the PBIX emitter
 *      (or operator) can wire OLS. Status is `manual_required`
 *      because Power BI OLS cannot be expressed purely in DAX —
 *      the role gets created, but a tabular-editor pass is needed
 *      to toggle column visibility.
 *
 *   7. Inheritance through dimension tables — when a reduction
 *      field is on a dimension referenced by a fact via the
 *      provided `relationships` graph, the emitted filter
 *      targets the dimension table directly so Power BI's
 *      cross-filter propagation handles the fact-table reduction
 *      automatically. Falls back to fact-table filter when the
 *      relationship can't be resolved.
 *
 * Out of scope (every project has a line):
 *   - Power BI workspace permissions (admins/members/contributors).
 *   - SAML claim-based RLS (CUSTOMDATA() patterns) — the existing
 *     SectionAccessAdvanced page already covers this and it's
 *     orthogonal to translating Section Access *files*.
 *   - DAX validation (we balance braces but don't parse — that's
 *     the PBIX validator's job).
 */
import type {
  RlsConversionStatus,
  SectionAccessRule,
} from "@shared/schema";

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

export interface AdDomainConfig {
  /**
   * Default NetBIOS / NT domain prefix. Bare NT logins (no `\`)
   * are prefixed with this when emitting the DAX literal so the
   * filter matches a security table populated from AD with
   * `DOMAIN\sam-account-name`.
   *
   * Example: `CORP` → bare `jdoe` becomes `CORP\jdoe`.
   */
  defaultDomain: string;
  /**
   * Alias map for cross-forest / merger scenarios. Key is the
   * domain prefix as it appears in the Qlik NTNAME literal;
   * value is the target on-prem domain the security table uses.
   *
   * Example: `{ "LEGACY": "CORP" }` rewrites
   *          `LEGACY\jdoe` → `CORP\jdoe`.
   */
  aliasMap: Record<string, string>;
  /**
   * UPN suffix used to project NT logins into UPN form for the
   * `USERPRINCIPALNAME()` comparison fallback. When set, the
   * NTNAME emitter additionally builds an OR branch matching
   * `USERPRINCIPALNAME() = "jdoe@<upnSuffix>"` so
   * Power-BI-cloud users (which get UPNs, not NT logins) still
   * resolve through the same role.
   */
  upnSuffix: string | null;
}

export const DEFAULT_AD_DOMAIN_CONFIG: AdDomainConfig = {
  defaultDomain: "CORP",
  aliasMap: {},
  upnSuffix: "your-company.example",
};

// ─────────────────────────────────────────────────────────────────────────────
// Inputs / outputs
// ─────────────────────────────────────────────────────────────────────────────

export interface RelationshipEdge {
  /** Fact-side table (the table the reduction filter would otherwise apply to). */
  factTable: string;
  /** Dimension-side table (the table that holds the reduction key). */
  dimensionTable: string;
  /** Field shared by the two tables (the join column). */
  field: string;
}

/**
 * Convert the worker's `relationshipDetector` output into edges the
 * translator can walk. Detected relationships use a `from→to` shape
 * with cardinality; for our purposes we want bidirectional edges so
 * that whichever side the Section Access rule is anchored on can
 * still discover a matching dim table for inheritance. We emit both
 * directions of every edge.
 */
export function detectedToRelationshipEdges(
  detected: ReadonlyArray<{
    fromTable: string;
    fromColumn: string;
    toTable: string;
    toColumn: string;
    cardinality: "manyToOne" | "oneToMany" | "oneToOne";
  }>,
): RelationshipEdge[] {
  const out: RelationshipEdge[] = [];
  for (const d of detected) {
    // Treat the *many* side as fact and the *one* side as dim. For
    // 1:1 relationships either side can be the fact, so we emit
    // both orientations.
    if (d.cardinality === "manyToOne" || d.cardinality === "oneToOne") {
      out.push({ factTable: d.fromTable, dimensionTable: d.toTable, field: d.fromColumn });
    }
    if (d.cardinality === "oneToMany" || d.cardinality === "oneToOne") {
      out.push({ factTable: d.toTable, dimensionTable: d.fromTable, field: d.toColumn });
    }
  }
  return out;
}

export interface TranslateOptions {
  /**
   * Active table the rule's `accessField` lives on. Defaults to
   * `"SecurityTable"` when omitted (matches the prior behaviour).
   */
  factTable?: string;
  /**
   * Star-schema edges — used to walk reductions through dim
   * tables so Power BI's auto cross-filter handles fact filtering.
   */
  relationships?: RelationshipEdge[];
  /**
   * Optional name for the security table that holds per-user
   * `(User, Field, Value)` permission rows. Defaults to
   * `"UserPermissions"`.
   */
  securityTable?: string;
  /**
   * Optional name for the AD groups table. Defaults to
   * `"UserGroups"`.
   */
  groupsTable?: string;
}

export interface TranslateResult {
  roleName: string;
  /** Power BI dataset table the DAX filter applies to. */
  tableName: string;
  /** DAX expression. `"TRUE()"` when no usable filter. */
  daxFilter: string;
  conversionStatus: RlsConversionStatus;
  /** 0..1 — reflects how much of the source we mechanically translated. */
  confidenceScore: number;
  /** Operator-facing warnings; one per limitation we couldn't paper over. */
  warnings: string[];
  /**
   * Source comment block embedded above the role definition in
   * the PBIX (also surfaced in the report). Captures the original
   * Section Access row + which translator branch fired.
   */
  sourceComment: string;
  /**
   * Columns Power BI OLS should hide for this role. Empty for
   * non-OMIT rules.
   */
  omittedColumns: Array<{ table: string; column: string }>;
  /** Stable machine-key for the translator branch (used by the report tally). */
  branch:
    | "user"
    | "group"
    | "ntname"
    | "admin"
    | "reduction"
    | "omit"
    | "empty";
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Escape a string for safe embedding inside a DAX double-quoted
 * literal. Power BI uses doubled-quotes (`""`) for an embedded
 * quote, the same as T-SQL. Backslashes are *not* escape
 * characters in DAX, so they pass through verbatim — this is
 * critical for NT-style logins like `DOMAIN\jdoe`.
 */
export function escapeDaxString(value: string): string {
  return value.replace(/"/g, '""');
}

/** Sanitize a value for use as the suffix of a Power BI role name. */
function safeRoleSuffix(s: string): string {
  return s.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

/**
 * Patterns the translator can't faithfully convert. Each entry maps
 * a regex (matched case-insensitively against `accessValue` and
 * `originalScript`) to a stable reason code + human warning.
 *
 *   - aggr_dynamic       : `Aggr(...)` — runtime aggregation that
 *                          DAX RLS can't replicate without rewriting
 *                          the model. Flagged for AI translation.
 *   - if_set_analysis    : `{<set>}` set-analysis inside a Section
 *                          Access value — Qlik-only construct.
 *   - peek_lookup        : `Peek('...')` row-pointer reads against
 *                          script-time variables — context lost in
 *                          PBIX runtime.
 */
const UNSUPPORTED_PATTERNS: ReadonlyArray<{
  re: RegExp;
  reason: string;
  message: string;
}> = [
  {
    re: /\bAggr\s*\(/i,
    reason: "aggr_dynamic",
    message:
      "Aggr() is a Qlik runtime aggregation that DAX RLS cannot replicate. Flagged for AI-assisted translation; the emitted role conservatively fails closed (FALSE()).",
  },
  {
    re: /\{\s*<[^>]+>\s*\}/,
    reason: "if_set_analysis",
    message:
      "Set-analysis ({<...>}) inside a Section Access value is a Qlik-only construct with no DAX equivalent.",
  },
  {
    re: /\bPeek\s*\(/i,
    reason: "peek_lookup",
    message:
      "Peek('...') reads from a script-time row pointer that doesn't exist at PBIX runtime; rewrite as a static value or LOOKUPVALUE.",
  },
];

/**
 * Returns the first matching unsupported pattern, or null. Walks
 * both `accessValue` and `originalScript` because Qlik allows the
 * dynamic construct to live in either place.
 */
function detectUnsupportedPattern(
  rule: SectionAccessRule,
): { reason: string; message: string } | null {
  const haystack = [rule.accessValue ?? "", rule.originalScript ?? ""].join("\n");
  if (!haystack.trim()) return null;
  for (const p of UNSUPPORTED_PATTERNS) {
    if (p.re.test(haystack)) return { reason: p.reason, message: p.message };
  }
  return null;
}

/**
 * Split a Qlik comma- or semicolon-separated list into trimmed,
 * non-empty values. Section Access rows commonly stack multiple
 * users/groups in a single `accessValue`.
 */
function splitList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function applyDomainAlias(
  value: string,
  config: AdDomainConfig,
): { domain: string; account: string } {
  const slash = value.indexOf("\\");
  if (slash === -1) {
    return { domain: config.defaultDomain, account: value };
  }
  const rawDomain = value.slice(0, slash).toUpperCase();
  const account = value.slice(slash + 1);
  const aliased = config.aliasMap[rawDomain];
  return { domain: aliased ?? rawDomain, account };
}

// ─────────────────────────────────────────────────────────────────────────────
// Translator branches
// ─────────────────────────────────────────────────────────────────────────────

function translateUser(
  rule: SectionAccessRule,
  opts: Required<Pick<TranslateOptions, "securityTable" | "factTable">>,
): TranslateResult {
  const users = splitList(rule.accessValue);
  const warnings: string[] = [];
  let dax: string;
  if (users.length === 0) {
    warnings.push(
      "USER row has no value — emitting `FALSE()` to fail closed.",
    );
    dax = "FALSE()";
  } else if (users.length === 1) {
    dax = `USERPRINCIPALNAME() = "${escapeDaxString(users[0])}"`;
  } else {
    const literals = users.map((u) => `"${escapeDaxString(u)}"`).join(", ");
    dax = `USERPRINCIPALNAME() IN { ${literals} }`;
  }
  return {
    roleName: `RLS_User_${safeRoleSuffix(users[0] ?? "empty")}`,
    tableName: opts.factTable,
    daxFilter: dax,
    conversionStatus: warnings.length === 0 ? "converted" : "needs_review",
    confidenceScore: warnings.length === 0 ? 0.95 : 0.4,
    warnings,
    sourceComment: buildSourceComment(rule, "user", users.join(", ")),
    omittedColumns: [],
    branch: "user",
  };
}

function translateGroup(
  rule: SectionAccessRule,
  opts: Required<Pick<TranslateOptions, "groupsTable" | "factTable">>,
): TranslateResult {
  const groups = splitList(rule.accessValue);
  const warnings: string[] = [];
  let dax: string;
  if (groups.length === 0) {
    warnings.push("GROUP row has no value — emitting `FALSE()` to fail closed.");
    dax = "FALSE()";
  } else {
    const branches = groups.map(
      (g) =>
        `CONTAINS('${opts.groupsTable}', '${opts.groupsTable}'[GroupName], "${escapeDaxString(g)}", '${opts.groupsTable}'[User], USERPRINCIPALNAME())`,
    );
    dax = branches.length === 1 ? branches[0] : branches.join(" || ");
  }
  return {
    roleName: `RLS_Group_${safeRoleSuffix(groups[0] ?? "empty")}`,
    tableName: opts.factTable,
    daxFilter: dax,
    conversionStatus: warnings.length === 0 ? "converted" : "needs_review",
    confidenceScore: warnings.length === 0 ? 0.85 : 0.4,
    warnings:
      warnings.length === 0
        ? [
            `Assumes a '${opts.groupsTable}' table exists with columns (User, GroupName) — populate it from the same AD source Qlik used.`,
          ]
        : warnings,
    sourceComment: buildSourceComment(rule, "group", groups.join(", ")),
    omittedColumns: [],
    branch: "group",
  };
}

function translateNtName(
  rule: SectionAccessRule,
  config: AdDomainConfig,
  opts: Required<Pick<TranslateOptions, "factTable">>,
): TranslateResult {
  const logins = splitList(rule.accessValue);
  const warnings: string[] = [];
  if (logins.length === 0) {
    warnings.push("NTNAME row has no value — emitting `FALSE()` to fail closed.");
    return {
      roleName: "RLS_NTName_empty",
      tableName: opts.factTable,
      daxFilter: "FALSE()",
      conversionStatus: "needs_review",
      confidenceScore: 0.3,
      warnings,
      sourceComment: buildSourceComment(rule, "ntname", ""),
      omittedColumns: [],
      branch: "ntname",
    };
  }
  const branches: string[] = [];
  const usedDomains = new Set<string>();
  for (const raw of logins) {
    const { domain, account } = applyDomainAlias(raw, config);
    usedDomains.add(domain);
    const ntLiteral = `${domain}\\${account}`;
    branches.push(
      `LOWER([NTName]) = LOWER("${escapeDaxString(ntLiteral)}")`,
    );
    if (config.upnSuffix) {
      const upn = `${account}@${config.upnSuffix}`;
      branches.push(
        `LOWER(USERPRINCIPALNAME()) = LOWER("${escapeDaxString(upn)}")`,
      );
    }
  }
  // Alias rewrites are useful forensic info — surface in the warnings.
  const aliasUsed = logins.some((l) => {
    const slash = l.indexOf("\\");
    if (slash === -1) return false;
    const prefix = l.slice(0, slash).toUpperCase();
    return prefix in config.aliasMap;
  });
  if (aliasUsed) {
    warnings.push(
      `One or more NT prefixes were rewritten via aliasMap (${Object.entries(
        config.aliasMap,
      )
        .map(([k, v]) => `${k}→${v}`)
        .join(", ")}).`,
    );
  }
  if (!config.upnSuffix) {
    warnings.push(
      "AD domain config has no `upnSuffix` — Power-BI-cloud users (UPN-based) won't match this role; set `upnSuffix` to enable the OR branch.",
    );
  }
  return {
    roleName: `RLS_NT_${safeRoleSuffix(logins[0])}`,
    tableName: opts.factTable,
    daxFilter: branches.length === 1 ? branches[0] : `(${branches.join(" || ")})`,
    conversionStatus: "converted",
    confidenceScore: config.upnSuffix ? 0.9 : 0.6,
    warnings,
    sourceComment: buildSourceComment(
      rule,
      "ntname",
      `${logins.join(", ")} [domain=${Array.from(usedDomains).join("|")}, upn=${config.upnSuffix ?? "—"}]`,
    ),
    omittedColumns: [],
    branch: "ntname",
  };
}

function translateAdmin(
  rule: SectionAccessRule,
  opts: Required<Pick<TranslateOptions, "factTable">>,
): TranslateResult {
  // ADMIN is documentation-only: Power BI workspace admins are
  // assigned at the workspace level (Members / Admins), not through
  // an RLS role. We emit an empty daxFilter (no DAX needed) and
  // status `documented` so downstream consumers can route this row
  // to a workspace-assignment task list rather than treating it as
  // a permissive RLS predicate.
  return {
    roleName: `RLS_Admin_${safeRoleSuffix(rule.accessValue ?? "all")}`,
    tableName: opts.factTable,
    // Empty daxFilter = no DAX needed (vs. legacy permissive
    // "TRUE()"). Status `manual_required` because Power BI workspace-
    // admin assignment is operator action, not auto-applied. The
    // schema enum has no `documented` value, so `manual_required` is
    // the closest fit and signals "no automatic emission".
    daxFilter: "",
    conversionStatus: "manual_required",
    confidenceScore: 1,
    warnings: [
      "ADMIN: assign this user as a Power BI workspace Admin/Member at deploy time. No RLS DAX is emitted; the entry is metadata only.",
    ],
    sourceComment: buildSourceComment(
      rule,
      "admin",
      rule.accessValue ?? "(all)",
    ),
    omittedColumns: [],
    branch: "admin",
  };
}

function translateReduction(
  rule: SectionAccessRule,
  opts: Required<TranslateOptions>,
): TranslateResult {
  const fields = (rule.reductionFields ?? []).filter((f) => f.trim().length > 0);
  const warnings: string[] = [];
  if (fields.length === 0) {
    warnings.push(
      "REDUCTION row has no `reductionFields` — emitting `TRUE()` (no row filter applied).",
    );
    return {
      roleName: "RLS_Reduction_empty",
      tableName: opts.factTable,
      daxFilter: "TRUE()",
      conversionStatus: "needs_review",
      confidenceScore: 0.2,
      warnings,
      sourceComment: buildSourceComment(rule, "reduction", "(no fields)"),
      omittedColumns: [],
      branch: "reduction",
    };
  }
  // Hard-pinned constant value (e.g. `REGION = "WEST"`).
  const pinned = rule.accessValue?.trim() ?? "";

  const branches: string[] = [];
  const inheritanceTargets: string[] = [];

  for (const field of fields) {
    const dim = findDimensionFor(field, opts.factTable, opts.relationships);
    const targetTable = dim ?? opts.factTable;
    if (dim) inheritanceTargets.push(`${field}→${dim}`);

    if (pinned && fields.length === 1) {
      branches.push(`'${targetTable}'[${field}] = "${escapeDaxString(pinned)}"`);
    } else {
      branches.push(
        `'${targetTable}'[${field}] IN ` +
          `CALCULATETABLE ( VALUES ( '${opts.securityTable}'[${field}] ), ` +
          `'${opts.securityTable}'[User] = USERPRINCIPALNAME() )`,
      );
    }
  }

  const dax = branches.length === 1 ? branches[0] : branches.join(" && ");
  if (inheritanceTargets.length > 0) {
    warnings.push(
      `Filter inherited through dimension table(s): ${inheritanceTargets.join(", ")}. Power BI's auto cross-filter handles fact-table reduction.`,
    );
  } else if (!pinned) {
    warnings.push(
      `Assumes a '${opts.securityTable}' table exists with columns (User, ${fields.join(", ")}) — populate it from the same source Qlik used.`,
    );
  }
  // Task #245 — warn when any branch anchors on the fact table, because a
  // fact-anchored row filter does NOT propagate to one-side (header/parent)
  // tables under Power BI's default single-direction relationships.
  const factAnchoredWarning = reductionPropagationWarning(
    inheritanceTargets.length < fields.length,
    opts.factTable,
    opts.relationships,
  );
  if (factAnchoredWarning) warnings.push(factAnchoredWarning);

  return {
    roleName: `RLS_Reduce_${safeRoleSuffix(fields.join("_"))}`,
    tableName: opts.factTable,
    daxFilter: dax,
    conversionStatus: "converted",
    confidenceScore: pinned && fields.length === 1 ? 0.95 : 0.8,
    warnings,
    sourceComment: buildSourceComment(
      rule,
      "reduction",
      `[fields=${fields.join(",")}, pin=${pinned || "—"}, inherit=${inheritanceTargets.join("|") || "—"}]`,
    ),
    omittedColumns: [],
    branch: "reduction",
  };
}

function translateOmit(
  rule: SectionAccessRule,
  opts: Required<Pick<TranslateOptions, "factTable">>,
): TranslateResult {
  const fields = (rule.omitFields ?? []).filter((f) => f.trim().length > 0);
  const warnings: string[] = [
    "OMIT is column-level — Power BI Object-Level Security (OLS) is required and cannot be set via DAX. Use Tabular Editor to mark the listed columns as `IsHidden=true` for this role after import. The role is emitted with `manual_required` status and `omittedColumns[]` populated so an analyst can apply OLS in one pass; the translator does NOT auto-emit OLS.",
  ];
  if (fields.length === 0) {
    warnings.push("OMIT row has no `omitFields` — nothing to hide.");
    return {
      roleName: "RLS_Omit_empty",
      tableName: opts.factTable,
      daxFilter: "TRUE()",
      conversionStatus: "needs_review",
      confidenceScore: 0.3,
      warnings,
      sourceComment: buildSourceComment(rule, "omit", "(no fields)"),
      omittedColumns: [],
      branch: "omit",
    };
  }
  return {
    roleName: `RLS_Omit_${safeRoleSuffix(fields.join("_"))}`,
    tableName: opts.factTable,
    daxFilter: "TRUE()",
    conversionStatus: "manual_required",
    confidenceScore: 0.5,
    warnings,
    sourceComment: buildSourceComment(rule, "omit", `[fields=${fields.join(",")}]`),
    omittedColumns: fields.map((column) => ({ table: opts.factTable, column })),
    branch: "omit",
  };
}

function buildSourceComment(
  rule: SectionAccessRule,
  branch: TranslateResult["branch"],
  detail: string,
): string {
  // Each emitted role carries this comment so an analyst reading
  // the PBIX role definition can trace it back to a specific
  // Section Access row without re-opening the source script.
  // The original script snippet (when present) is included so the
  // audit trail is self-contained — auditors don't need to re-open
  // the QVW/QVF to verify a role.
  const line1 = `-- Section Access → RLS [branch=${branch}, type=${rule.accessType}, field=${rule.accessField}]`;
  const line2 = detail ? `-- value: ${detail}` : "";
  const line3 = rule.notes ? `-- notes: ${rule.notes}` : "";
  const lines = [line1, line2, line3].filter(Boolean);
  if (rule.originalScript) {
    // Truncate to keep the embedded comment manageable; full row
    // remains available via the API on the persisted SectionAccessRule.
    const snippet = rule.originalScript.trim().slice(0, 400);
    const indented = snippet
      .split("\n")
      .map((l) => `--   ${l}`)
      .join("\n");
    lines.push("-- source:", indented);
  }
  return lines.join("\n");
}

/**
 * Build *just* the reduction sub-predicate (no role wrapping).
 * Used both by the standalone `translateReduction` branch and by
 * the composer in `translateSectionAccess` so a USER/GROUP/NTNAME
 * rule that *also* carries reductionFields gets the row filter
 * AND'd to its identity predicate.
 *
 * Returns `null` when the rule has no usable reduction fields.
 */
function buildReductionPredicate(
  rule: SectionAccessRule,
  opts: Required<Pick<TranslateOptions, "factTable" | "securityTable" | "relationships">>,
): { dax: string; warnings: string[]; inheritanceTargets: string[] } | null {
  const fields = (rule.reductionFields ?? []).filter((f) => f.trim().length > 0);
  if (fields.length === 0) return null;
  const pinned = rule.accessValue?.trim() ?? "";
  const branches: string[] = [];
  const inheritanceTargets: string[] = [];
  for (const field of fields) {
    const dim = findDimensionFor(field, opts.factTable, opts.relationships);
    const targetTable = dim ?? opts.factTable;
    if (dim) inheritanceTargets.push(`${field}→${dim}`);
    if (pinned && fields.length === 1 && rule.accessType === "reduction") {
      // Pinned constant only applies when the rule is *primarily* a
      // reduction (e.g. `ACCESS = USER, USERID = jdoe, REGION = WEST`
      // — here REGION=WEST is pinned). For composed USER+REDUCTION
      // rules we always go through the security-table lookup so
      // the reduction is actually per-user.
      branches.push(`'${targetTable}'[${field}] = "${escapeDaxString(pinned)}"`);
    } else {
      branches.push(
        `'${targetTable}'[${field}] IN ` +
          `CALCULATETABLE ( VALUES ( '${opts.securityTable}'[${field}] ), ` +
          `'${opts.securityTable}'[User] = USERPRINCIPALNAME() )`,
      );
    }
  }
  const warnings: string[] = [];
  if (inheritanceTargets.length > 0) {
    warnings.push(
      `Filter inherited through dimension table(s): ${inheritanceTargets.join(", ")}. Power BI's auto cross-filter handles fact-table reduction.`,
    );
  } else if (!pinned) {
    warnings.push(
      `Assumes a '${opts.securityTable}' table exists with columns (User, ${fields.join(", ")}) — populate it from the same source Qlik used.`,
    );
  }
  // Task #245 — same fact-anchored propagation warning as `translateReduction`,
  // for the composed USER/GROUP + REDUCTION path.
  const factAnchoredWarning = reductionPropagationWarning(
    inheritanceTargets.length < fields.length,
    opts.factTable,
    opts.relationships,
  );
  if (factAnchoredWarning) warnings.push(factAnchoredWarning);
  return {
    dax: branches.length === 1 ? branches[0] : branches.join(" && "),
    warnings,
    inheritanceTargets,
  };
}

/**
 * Compose-aware DAX combiner. Wraps each predicate in parens when
 * the other side is non-trivial so operator precedence stays
 * unambiguous (`&&` binds tighter than `||` in DAX, but the safe
 * thing is parens).
 */
function combinePredicates(
  identity: string | null,
  reduction: string | null,
): string {
  if (identity && reduction) return `(${identity}) && (${reduction})`;
  return identity ?? reduction ?? "TRUE()";
}

function findDimensionFor(
  field: string,
  factTable: string,
  relationships: RelationshipEdge[],
): string | null {
  const hit = relationships.find(
    (e) => e.factTable === factTable && e.field.toLowerCase() === field.toLowerCase(),
  );
  return hit?.dimensionTable ?? null;
}

/**
 * Task #245 — honest warning for a reduction row filter that anchors directly
 * on the fact table. When a reduction field has no matching dimension edge,
 * `findDimensionFor` returns null and the filter targets the fact itself.
 * Power BI's default single-direction relationships only propagate that filter
 * from the fact toward the MANY side — they do NOT reach tables on the ONE side
 * of a relationship to the fact (e.g. header/parent tables), whose rows then
 * stay unfiltered: a potential PHI exposure. The translator is pure DAX and
 * does NOT model or control relationship security-filtering direction (`ir.ts`
 * carries only `crossFilteringBehavior`, never `securityFilteringBehavior`), so
 * it cannot fix this safely — it flags the risk for operator verification.
 *
 * Stays quiet for single-table models (the fact participates in no
 * relationship ⇒ nothing to propagate to) so the warning signals a real gap
 * rather than crying wolf. Fires when ANY per-field branch is fact-anchored —
 * including mixed-field rules where some fields resolve to a dimension and
 * others don't. `relationships` is the bidirectional edge set, so testing
 * either endpoint detects fact participation regardless of edge orientation.
 */
function reductionPropagationWarning(
  factAnchored: boolean,
  factTable: string,
  relationships: RelationshipEdge[],
): string | null {
  if (!factAnchored) return null;
  const factHasRelatedTables = relationships.some(
    (e) => e.factTable === factTable || e.dimensionTable === factTable,
  );
  if (!factHasRelatedTables) return null;
  return (
    `Row filter is applied directly to fact table '${factTable}'. With Power BI's default ` +
    `single-direction relationships this filter will NOT propagate to tables on the one-side of a ` +
    `relationship to '${factTable}' (e.g. header/parent tables), leaving their rows unfiltered — a ` +
    `potential data-exposure gap. Verify no related table exposes protected rows: enable bidirectional ` +
    `cross-filtering (with security-filtering) on the affected relationship, or add an equivalent RLS ` +
    `filter to those tables.`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

export function translateSectionAccess(
  rule: SectionAccessRule,
  config: AdDomainConfig = DEFAULT_AD_DOMAIN_CONFIG,
  options: TranslateOptions = {},
): TranslateResult {
  const resolved = {
    factTable: options.factTable ?? "SecurityTable",
    securityTable: options.securityTable ?? "UserPermissions",
    groupsTable: options.groupsTable ?? "UserGroups",
    relationships: options.relationships ?? [],
  };

  // Translate the *primary* branch first (driven by accessType),
  // then compose any cross-cutting metadata the rule also carries:
  //
  //   - reductionFields  → AND a per-user row filter into the daxFilter
  //   - omitFields       → annotate omittedColumns + manual_required
  //                        flag (OLS is column-level, not DAX-level)
  //
  // Real Section Access rows often combine identity + reduction +
  // omit on the *same* row (e.g. `ACCESS = USER, USERID = jdoe,
  // REGION = WEST, OMIT = SSN`). The pre-compose branch-exclusive
  // path emitted only the primary predicate and silently dropped
  // the rest — see Task #60 code-review fix.
  // Pre-flight: catch dynamic Qlik constructs (Aggr(), set-analysis,
  // Peek()) BEFORE branch translation. These have no faithful DAX
  // RLS mapping; we fail closed and surface a stable reason code so
  // the AI suggester (Task #55) can pick the row up later.
  const unsupported = detectUnsupportedPattern(rule);
  if (unsupported) {
    return {
      roleName: `RLS_Unsupported_${safeRoleSuffix(unsupported.reason)}`,
      tableName: resolved.factTable,
      daxFilter: "FALSE()",
      conversionStatus: "incompatible",
      confidenceScore: 0,
      warnings: [
        unsupported.message,
        `[unsupported_pattern:${unsupported.reason}]`,
      ],
      sourceComment: buildSourceComment(
        rule,
        "empty",
        `[unsupported=${unsupported.reason}]`,
      ),
      omittedColumns: [],
      branch: "empty",
    };
  }

  let primary: TranslateResult;
  // ADMIN is surfaced by the parser as `accessType=user` with
  // `accessField === "ADMIN"` (the schema enum has no admin value).
  // Detect on accessField BEFORE the switch so composition (below)
  // applies uniformly to ADMIN rules carrying reductionFields/
  // omitFields.
  if (rule.accessField?.toUpperCase() === "ADMIN") {
    primary = translateAdmin(rule, resolved);
  } else switch (rule.accessType) {
    case "user":
    case "userid":
      primary = translateUser(rule, resolved);
      break;
    case "group":
      primary = translateGroup(rule, resolved);
      break;
    case "ntname":
      primary = translateNtName(rule, config, resolved);
      break;
    case "reduction":
      primary = translateReduction(rule, resolved);
      break;
    case "omit":
      primary = translateOmit(rule, resolved);
      break;
    default: {
      // The schema's enum already constrains this; the explicit
      // branch keeps the report tally honest if a new enum value
      // ships before this file is updated.
      const _exhaustive: never = rule.accessType;
      void _exhaustive;
      primary = {
        roleName: `RLS_Unknown_${safeRoleSuffix(String(rule.accessType))}`,
        tableName: resolved.factTable,
        daxFilter: "FALSE()",
        conversionStatus: "incompatible",
        confidenceScore: 0,
        warnings: [`Unrecognized accessType: ${String(rule.accessType)}`],
        sourceComment: buildSourceComment(rule, "empty", ""),
        omittedColumns: [],
        branch: "empty",
      };
    }
  }

  // Compose reduction onto a non-reduction primary (USER/GROUP/
  // NTNAME/ADMIN). The reduction translator already incorporates
  // its own row filter, so we skip composition when reduction *is*
  // the primary branch.
  if (
    rule.accessType !== "reduction" &&
    (rule.reductionFields?.length ?? 0) > 0
  ) {
    const reduction = buildReductionPredicate(rule, resolved);
    if (reduction) {
      // Replace (don't AND) when the primary was a no-op shortcut:
      // TRUE() (legacy default) or "" (ADMIN documentation-only).
      const wasTrueShortcut =
        primary.daxFilter === "TRUE()" || primary.daxFilter === "";
      primary = {
        ...primary,
        daxFilter: wasTrueShortcut
          ? reduction.dax
          : combinePredicates(primary.daxFilter, reduction.dax),
        warnings: [
          ...primary.warnings,
          `Composed with REDUCTION on field(s): ${(rule.reductionFields ?? []).join(", ")}.`,
          ...reduction.warnings,
        ],
        // Composing identity + reduction is the higher-fidelity
        // outcome — bump confidence slightly when the primary was
        // already converted, keep `needs_review` otherwise.
        confidenceScore: Math.max(primary.confidenceScore, 0.85),
      };
    }
  }

  // Compose omit onto a non-omit primary. OMIT is column-level so
  // it never changes daxFilter — it surfaces via omittedColumns +
  // a manual_required hint so the analyst knows to apply OLS in
  // Tabular Editor for this role after import.
  if (
    rule.accessType !== "omit" &&
    (rule.omitFields?.length ?? 0) > 0
  ) {
    const omitFields = (rule.omitFields ?? []).filter(
      (f) => f.trim().length > 0,
    );
    if (omitFields.length > 0) {
      primary = {
        ...primary,
        omittedColumns: omitFields.map((column) => ({
          table: resolved.factTable,
          column,
        })),
        warnings: [
          ...primary.warnings,
          `Composed with OMIT on column(s): ${omitFields.join(", ")}. Apply Object-Level Security via Tabular Editor (mark IsHidden=true for this role).`,
        ],
        // OMIT requires manual OLS work — surface it as the
        // conservative conversionStatus unless we were already
        // in a worse state.
        conversionStatus:
          primary.conversionStatus === "incompatible"
            ? "incompatible"
            : "manual_required",
      };
    }
  }

  return primary;
}

export interface TranslationSummary {
  total: number;
  converted: number;
  needsReview: number;
  manualRequired: number;
  incompatible: number;
  perBranch: Record<TranslateResult["branch"], number>;
  adDomain: { defaultDomain: string; upnSuffix: string | null; aliases: number };
}

export function summarizeTranslations(
  results: TranslateResult[],
  config: AdDomainConfig,
): TranslationSummary {
  const perBranch: Record<TranslateResult["branch"], number> = {
    user: 0,
    group: 0,
    ntname: 0,
    admin: 0,
    reduction: 0,
    omit: 0,
    empty: 0,
  };
  let converted = 0;
  let needsReview = 0;
  let manualRequired = 0;
  let incompatible = 0;
  for (const r of results) {
    perBranch[r.branch]++;
    switch (r.conversionStatus) {
      case "converted":
        converted++;
        break;
      case "needs_review":
        needsReview++;
        break;
      case "manual_required":
        manualRequired++;
        break;
      case "incompatible":
        incompatible++;
        break;
    }
  }
  return {
    total: results.length,
    converted,
    needsReview,
    manualRequired,
    incompatible,
    perBranch,
    adDomain: {
      defaultDomain: config.defaultDomain,
      upnSuffix: config.upnSuffix,
      aliases: Object.keys(config.aliasMap).length,
    },
  };
}

/**
 * Translate a batch and bucket by accessType — used by the
 * worker to stamp `ConversionReport.sectionAccessTranslation`
 * and by the bulk generate route.
 *
 * ADMIN rules are routed through `translateAdmin` even though
 * the schema enum doesn't have an `admin` value (the parser
 * surfaces it as `user` with `accessField === "ADMIN"`); we
 * detect on `accessField` to keep the schema small.
 */
export function translateMany(
  rules: SectionAccessRule[],
  config: AdDomainConfig = DEFAULT_AD_DOMAIN_CONFIG,
  options: TranslateOptions = {},
): TranslateResult[] {
  // ADMIN routing now happens *inside* translateSectionAccess so
  // composition (USER+REDUCTION, ADMIN+OMIT, etc.) applies
  // uniformly. translateMany stays as the call-site boundary that
  // controls config/options injection.
  return rules.map((rule) => translateSectionAccess(rule, config, options));
}
