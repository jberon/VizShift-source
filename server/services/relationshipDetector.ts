/**
 * Task #57 — Relationship detector.
 *
 * Mines a Qlik load script for candidate Power BI table relationships
 * using the same conventions Qlik uses for its associative engine:
 *
 *   1. Two tables share an identically-named field → candidate.
 *   2. The field matches a key naming convention (`*_ID`, `*_Key`,
 *      `Key_*`) → high confidence; this is the dominant rule analysts
 *      use to wire up relationships in Qlik.
 *   3. Three or more tables share the same field name → ambiguous;
 *      surfaced in `flagged[]` rather than guessed at, because the
 *      "one" side is non-obvious without row counts.
 *   4. `WHERE EXISTS(KeyField, ...)` references in the script confirm
 *      the field is being used as a join key → high confidence.
 *
 * Output is stamped into `conversionReport.relationships` and (when
 * both endpoints exist in the emitted DataModelSchema) emitted into
 * `model.relationships[]` of the PBIX.
 *
 * This is intentionally conservative:
 *   - Many-to-many (bridge tables) is out of scope per task spec.
 *   - Bidirectional cross-filter is left as a manual decision.
 *   - Composite keys are out of scope.
 */

import {
  buildConservativeAssociationModel,
  type ConservativeAssociationModel,
} from "./scriptAnalyzer";
import type { ScriptAnalysisDiagnostic } from "@shared/analytics";
import { extractStoreStatements } from "./qvdSuggestionMiner";

export interface DetectedRelationship {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  cardinality: "manyToOne" | "oneToMany" | "oneToOne";
  crossFilter: "single" | "both";
  isActive: boolean;
  confidence: "high" | "medium" | "low";
  /** Rule key — surfaces in the conversion report and audits. */
  rule: RelationshipRuleKey;
  notes?: string;
}

export interface FlaggedRelationship {
  field: string;
  tables: string[];
  reason: string;
  /**
   * Always `true` for flagged relationships. Lifted from the implicit
   * "flagged ⇒ review" convention into an explicit field so UI/audit
   * consumers can branch on it without re-deriving meaning from
   * `flagged.length > 0`.
   */
  requiresManualReview: true;
}

export interface RelationshipDetectionResult {
  detected: DetectedRelationship[];
  flagged: FlaggedRelationship[];
  counts: { detected: number; flagged: number; requiresManualReview: number };
  diagnostics?: ScriptAnalysisDiagnostic[];
  truncated?: boolean;
  parserVersion?: string;
}

export type RelationshipRuleKey =
  | "key_naming_convention"
  | "where_exists_join"
  | "identical_field_name"
  | "identical_field_name_no_lineage";

export const RELATIONSHIP_RULE_LABELS: Record<RelationshipRuleKey, string> = {
  key_naming_convention: "Key naming convention (*_ID / *_Key / Key_*)",
  where_exists_join: "WHERE EXISTS(...) reference in load script",
  identical_field_name: "Identical field name across tables",
  identical_field_name_no_lineage:
    "Identical field name with no shared upstream lineage — possible accidental collision",
};

/**
 * Allowlist of suffixes/prefixes that mark a field as a likely key.
 * Bare `ID`/`KEY` (no underscore) are intentionally excluded — the
 * task spec is `*_ID`, `*_Key`, `Key_*`, and matching `Paid`/`Basket`
 * as key fields would produce false-positive high-confidence
 * relationships.
 */
const KEY_SUFFIXES = ["_ID", "_KEY"];
const KEY_PREFIXES = ["KEY_"];

function looksLikeKey(field: string): boolean {
  const upper = field.toUpperCase();
  if (KEY_PREFIXES.some((p) => upper.startsWith(p))) return true;
  // Suffix check, but require at least one character before the suffix
  // so a bare "ID" still matches but a stray "_ID" does not.
  for (const s of KEY_SUFFIXES) {
    if (upper.length > s.length && upper.endsWith(s)) return true;
  }
  return false;
}

/**
 * Strip the key suffix/prefix to get the entity stem so we can match a
 * key field to its likely "one"-side table. `Customer_ID` → `CUSTOMER`,
 * which then matches a `Customers` table.
 */
function keyStem(field: string): string {
  let upper = field.toUpperCase();
  for (const p of KEY_PREFIXES) {
    if (upper.startsWith(p)) {
      upper = upper.slice(p.length);
      break;
    }
  }
  for (const s of KEY_SUFFIXES) {
    if (upper.length > s.length && upper.endsWith(s)) {
      upper = upper.slice(0, -s.length);
      break;
    }
  }
  return upper.replace(/[_-]+$/, "");
}

/**
 * True when `tableName` looks like the "one" side for the given key
 * field — i.e. its name shares a stem with the key. Plural forms
 * (`Customers`) match singular keys (`Customer_ID`).
 */
function tableMatchesKeyStem(tableName: string, field: string): boolean {
  const stem = keyStem(field);
  if (!stem) return false;
  const upper = tableName.toUpperCase();
  if (upper === stem) return true;
  if (upper === stem + "S") return true; // plural
  if (upper + "S" === stem) return true; // table singular, key plural-ish
  if (upper.endsWith(stem)) return true; // Dim_Customer ↔ Customer_ID
  return false;
}

/** Pull WHERE EXISTS(field, ...) references from the script. */
export function extractExistsKeys(script: string): Set<string> {
  const out = new Set<string>();
  const re = /\bEXISTS\s*\(\s*\[?([\w]+)\]?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(script)) !== null) {
    out.add(m[1]);
  }
  return out;
}

export interface DetectRelationshipsOptions {
  /**
   * When provided, relationships are filtered to only those where both
   * endpoints exist in this list. Used by the PBIX emitter so we never
   * emit a relationship pointing at a table the model doesn't contain
   * (Power BI Desktop rejects orphan refs).
   */
  emittedTables?: string[];
}

export function detectRelationships(
  script: string | undefined | null,
  opts: DetectRelationshipsOptions = {},
): RelationshipDetectionResult {
  if (!script || !script.trim()) {
    return { detected: [], flagged: [], counts: { detected: 0, flagged: 0, requiresManualReview: 0 } };
  }

  const model = buildConservativeAssociationModel(script);
  const diagnostics = model.diagnostics;
  const tableFields = model.tableFields;

  // Build per-table lineage signature so we can distinguish two
  // tables that share an upstream system from two tables that just
  // happen to have a same-named column. Signals include source kind,
  // connection name, source table, file-path root, and any STORE
  // INTO destinations the script writes (shared QVD lineage).
  const lineageSignals = buildLineageSignals(model, script);

  const tables = Array.from(tableFields.keys()).sort();
  if (tables.length < 2) {
    return {
      detected: [],
      flagged: [],
      counts: { detected: 0, flagged: 0, requiresManualReview: diagnostics.length },
      ...(diagnostics.length ? { diagnostics } : {}),
      ...(model.truncated ? { truncated: true } : {}),
      parserVersion: model.parserVersion,
    };
  }

  const existsKeys = extractExistsKeys(
    model.eligibleStatements.map(({ statement }) => statement.rawScript).join("\n"),
  );
  const emittedSet = opts.emittedTables ? new Set(opts.emittedTables) : null;
  const detected: DetectedRelationship[] = [];
  const flagged: FlaggedRelationship[] = [];

  const fieldEntries: Array<[string, string[]]> = [];
  model.fieldIndex.forEach((owners, field) => {
    fieldEntries.push([
      owners[0]?.field ?? field,
      owners
        .map((owner) => model.tableNames.get(owner.tableKey) ?? owner.tableKey)
        .sort((a, b) => a.localeCompare(b)),
    ]);
  });
  fieldEntries.sort(([a], [b]) => a.localeCompare(b));
  for (const [field, owners] of fieldEntries) {
    if (owners.length < 2) continue;
    if (owners.length >= 3) {
      flagged.push({
        field,
        tables: [...owners],
        reason: `Field "${field}" appears in ${owners.length} tables — ambiguous join, manual review required`,
        requiresManualReview: true,
      });
      continue;
    }

    const [a, b] = owners;
    if (emittedSet && (
      !emittedSet.has(a) ||
      !emittedSet.has(b)
    )) {
      // Emitter mode: skip relationships whose endpoints aren't in the
      // generated DataModelSchema. The detector still surfaces them in
      // the analyst-facing report (called separately, without
      // `emittedTables`).
      continue;
    }

    const isKeyName = looksLikeKey(field);
    const isExistsKey = existsKeys.has(field);

    // Pick "many" vs "one" side. If one of the table names matches the
    // key's entity stem (Customer_ID ↔ Customers), that table is the
    // dimension (one) and the other is the fact (many). Otherwise
    // default to many-to-one with the second table as the "one" side
    // — this is the safe Qlik default.
    let fromTable = a;
    let toTable = b;
    if (isKeyName) {
      if (tableMatchesKeyStem(b, field) && !tableMatchesKeyStem(a, field)) {
        fromTable = a;
        toTable = b;
      } else if (tableMatchesKeyStem(a, field) && !tableMatchesKeyStem(b, field)) {
        fromTable = b;
        toTable = a;
      }
    }

    let confidence: DetectedRelationship["confidence"] = "medium";
    let rule: RelationshipRuleKey = "identical_field_name";
    const noteParts: string[] = [];
    if (isKeyName) {
      confidence = "high";
      rule = "key_naming_convention";
      noteParts.push(`Field "${field}" matches *_ID / *_Key / Key_* convention`);
    }
    if (isExistsKey) {
      confidence = "high";
      // EXISTS evidence wins the rule label — it's stronger than naming.
      rule = "where_exists_join";
      noteParts.push(`Referenced by WHERE EXISTS(${field}, ...) in load script`);
    }

    // Lineage tiebreaker. When the only signal is "two tables share a
    // column name" (no key convention, no EXISTS reference), check
    // whether the tables share any upstream lineage attribute. If they
    // diverge entirely (e.g. one is a SQL extract, the other is an
    // inline literal), demote to low confidence and flag the rule —
    // analyst should verify it isn't an accidental collision.
    if (confidence === "medium" && rule === "identical_field_name") {
      const sigA = lineageSignals.get(a);
      const sigB = lineageSignals.get(b);
      const lineageVerdict = compareLineage(sigA, sigB);
      if (lineageVerdict === "shared") {
        noteParts.push(
          `Both tables share upstream lineage (${describeSharedLineage(sigA, sigB)})`,
        );
      } else if (lineageVerdict === "divergent") {
        confidence = "low";
        rule = "identical_field_name_no_lineage";
        noteParts.push(
          `No shared upstream lineage — possible accidental field-name collision`,
        );
      }
      // "unknown" (no lineage signals on either side) leaves confidence
      // at medium so partially-parsed scripts don't get over-penalized.
    }

    detected.push({
      fromTable,
      fromColumn: field,
      toTable,
      toColumn: field,
      cardinality: "manyToOne",
      crossFilter: "single",
      isActive: true,
      confidence,
      rule,
      ...(noteParts.length > 0 ? { notes: noteParts.join("; ") } : {}),
    });
  }

  // Stable ordering so audits / snapshot tests are deterministic.
  detected.sort((x, y) =>
    x.fromTable.localeCompare(y.fromTable) ||
    x.toTable.localeCompare(y.toTable) ||
    x.fromColumn.localeCompare(y.fromColumn),
  );
  flagged.sort((x, y) => x.field.localeCompare(y.field));

  return {
    detected,
    flagged,
    counts: {
      detected: detected.length,
      flagged: flagged.length,
      requiresManualReview: flagged.length + diagnostics.length,
    },
    ...(diagnostics.length ? { diagnostics } : {}),
    ...(model.truncated ? { truncated: true } : {}),
    parserVersion: model.parserVersion,
  };
}

// ─── Lineage signals ─────────────────────────────────────────────────────────

interface LineageSignal {
  sourceKind?: string;
  connectionName?: string;
  sourceTable?: string;
  filePathRoot?: string;
  /** QVD destinations this table is STOREd to (shared output lineage). */
  storeDestinations: Set<string>;
}

function pathRoot(p: string | undefined): string | undefined {
  if (!p) return undefined;
  // Normalize "lib://Conn/folder/file.qvd" → "lib://conn/folder"
  const noQuotes = p.replace(/^['"]+|['"]+$/g, "").toLowerCase();
  const lastSlash = Math.max(noQuotes.lastIndexOf("/"), noQuotes.lastIndexOf("\\"));
  // Only treat as a "root" when the path actually has a directory
  // component. A bare basename like `A.qvd` carries no folder
  // information, so returning the filename itself would falsely
  // declare two unrelated files as having "different" roots and
  // trigger a divergence demote.
  return lastSlash > 0 ? noQuotes.slice(0, lastSlash) : undefined;
}

function buildLineageSignals(
  model: ConservativeAssociationModel,
  script: string,
): Map<string, LineageSignal> {
  const out = new Map<string, LineageSignal>();
  for (const { statement: stmt, effectiveTableName } of model.eligibleStatements) {
    const sig: LineageSignal = out.get(effectiveTableName) ?? { storeDestinations: new Set() };
    if (!sig.sourceKind && stmt.source.kind && stmt.source.kind !== "unknown") {
      sig.sourceKind = stmt.source.kind;
    }
    if (!sig.connectionName && stmt.source.connectionName) {
      sig.connectionName = stmt.source.connectionName.toLowerCase();
    }
    if (!sig.sourceTable && stmt.source.sourceTable) {
      sig.sourceTable = stmt.source.sourceTable.toLowerCase();
    }
    if (!sig.filePathRoot) {
      sig.filePathRoot = pathRoot(stmt.source.filePath);
    }
    out.set(effectiveTableName, sig);
  }
  // Layer in STORE INTO destinations so two tables that ultimately
  // write to the same QVD root share a lineage signal even if their
  // immediate sources differ.
  try {
    for (const store of extractStoreStatements(script)) {
      if (!store.tableName || !out.has(store.tableName)) continue;
      const sig = out.get(store.tableName) ?? { storeDestinations: new Set<string>() };
      const dest = store.qvdBasename?.toLowerCase();
      if (dest) sig.storeDestinations.add(dest);
      out.set(store.tableName, sig);
    }
  } catch {
    // Best-effort: a STORE-parsing hiccup must not break detection.
  }
  return out;
}

type LineageVerdict = "shared" | "divergent" | "unknown";

function compareLineage(a: LineageSignal | undefined, b: LineageSignal | undefined): LineageVerdict {
  // No signals on either side → don't penalize partially-parsed scripts.
  const aHas = a && hasAnyLineage(a);
  const bHas = b && hasAnyLineage(b);
  if (!aHas || !bHas) return "unknown";
  // Strong shared-lineage signals (specific overlap):
  //   - same named LIB CONNECT
  //   - same file-path root (same folder/share)
  //   - shared STORE INTO destination (same QVD basename)
  // `sourceKind` alone (e.g., both "csv" or both "sql_server") is too
  // weak to declare shared lineage — two unrelated CSVs from different
  // folders aren't lineage-shared just because they're both files.
  if (a!.connectionName && b!.connectionName && a!.connectionName === b!.connectionName) return "shared";
  if (a!.filePathRoot && b!.filePathRoot && a!.filePathRoot === b!.filePathRoot) return "shared";
  let sharedStore = false;
  a!.storeDestinations.forEach((d) => {
    if (b!.storeDestinations.has(d)) sharedStore = true;
  });
  if (sharedStore) return "shared";

  // Divergent only when there is *positive* evidence of different
  // upstream systems — different source kinds (SQL vs CSV), or both
  // sides naming different connections / different path roots. Mere
  // absence of overlap is treated as "unknown" so we don't punish two
  // QVDs in sibling folders that may well be the same system.
  if (a!.sourceKind && b!.sourceKind && a!.sourceKind !== b!.sourceKind) return "divergent";
  if (a!.connectionName && b!.connectionName && a!.connectionName !== b!.connectionName) return "divergent";
  if (a!.filePathRoot && b!.filePathRoot && a!.filePathRoot !== b!.filePathRoot) return "divergent";
  return "unknown";
}

function hasAnyLineage(s: LineageSignal): boolean {
  return Boolean(
    s.sourceKind || s.connectionName || s.sourceTable || s.filePathRoot || s.storeDestinations.size > 0,
  );
}

function describeSharedLineage(a: LineageSignal | undefined, b: LineageSignal | undefined): string {
  if (!a || !b) return "shared";
  if (a.connectionName && a.connectionName === b.connectionName) return `same connection: ${a.connectionName}`;
  if (a.filePathRoot && a.filePathRoot === b.filePathRoot) return `same path root: ${a.filePathRoot}`;
  let sharedDest: string | undefined;
  a.storeDestinations.forEach((d) => {
    if (!sharedDest && b.storeDestinations.has(d)) sharedDest = d;
  });
  if (sharedDest) return `STORE INTO same destination: ${sharedDest}`;
  return "shared";
}

/**
 * Task #81 — IR-shape adapter. Returns the canonical `IrRelationship[]`
 * the new PBIX writer pipeline (`server/services/pbix/writers/index.ts`)
 * consumes. This is the first translator migrated to IR-emission per
 * ADR-002 §"Translator migration policy" (smallest surface first).
 * `relationshipsToTomBlock` is preserved for any external caller until
 * they migrate; the `legacyWriter` emits the same TOM split-cardinality
 * shape from the IR, so output is bit-identical. `crossFilteringBehavior`
 * defaults to `oneDirection` — bidirectional is a manual analyst
 * decision because it changes performance.
 */
export function relationshipsToIr(
  rels: DetectedRelationship[],
): import("./pbix/ir").IrRelationship[] {
  return rels.map((r, idx) => ({
    name: `rel_${idx}_${r.fromTable}_${r.fromColumn}_${r.toTable}`.replace(/[^A-Za-z0-9_]/g, "_"),
    fromTable: r.fromTable,
    fromColumn: r.fromColumn,
    toTable: r.toTable,
    toColumn: r.toColumn,
    cardinality: r.cardinality,
    crossFilteringBehavior: r.crossFilter === "both" ? "bothDirections" : "oneDirection",
    isActive: r.isActive,
  }));
}

export function relationshipsToTomBlock(rels: DetectedRelationship[]): Array<{
  name: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  fromCardinality: "many" | "one";
  toCardinality: "many" | "one";
  crossFilteringBehavior: "oneDirection" | "bothDirections";
  isActive: boolean;
}> {
  return rels.map((r, idx) => {
    const [from, to] = r.cardinality === "oneToMany"
      ? (["one", "many"] as const)
      : r.cardinality === "oneToOne"
        ? (["one", "one"] as const)
        : (["many", "one"] as const);
    return {
      name: `rel_${idx}_${r.fromTable}_${r.fromColumn}_${r.toTable}`.replace(/[^A-Za-z0-9_]/g, "_"),
      fromTable: r.fromTable,
      fromColumn: r.fromColumn,
      toTable: r.toTable,
      toColumn: r.toColumn,
      fromCardinality: from,
      toCardinality: to,
      crossFilteringBehavior: r.crossFilter === "both" ? "bothDirections" : "oneDirection",
      isActive: r.isActive,
    };
  });
}
