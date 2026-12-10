/**
 * Task #217 — Qlik-field → DAX `'Table'[Column]` resolver + per-tuple
 * dimension-tuple builder for the measure-fidelity comparator.
 *
 * The comparator's grand-total path (`__total__`, empty dim tuple) never
 * needed a field resolver: an unfiltered measure evaluates identically on
 * both sides. Per-dimension-tuple sampling does — the XMLA side has to
 * filter by a real `'Table'[Column]`, and VizShift's single-table output
 * model means a naive `table=field, column=field` guess emits a phantom
 * reference that silently returns the grand total (or errors) instead of
 * the sliced cell.
 *
 * The canonical source of the mapping is the IR's `model.tablesByField`
 * (`buildTablesByField` below, called from `buildIrForGeneratePbix`). The
 * fire-and-forget runner cannot cheaply rebuild the full IR, so it
 * reconstructs an equivalent map from the persisted `data_mappings`
 * (`buildTablesByFieldFromMappings`) — both key by the Qlik SOURCE field
 * name AND the DAX target column name so a tuple sourced from either side
 * resolves.
 *
 * Honesty policy: `resolveDaxColumn` returns `null` when a field is not in
 * the map. Callers MUST skip (or honestly error) that tuple rather than
 * fabricate a `table=field` guess — a wrong slice is worse than a missing
 * one.
 */
import type { DimensionTuple } from "./measureEvaluator";

export interface DaxColumnRef {
  table: string;
  column: string;
}

/** Qlik field name (source OR target) → DAX column reference. */
export type TablesByField = Record<string, DaxColumnRef>;

/** Minimal shape of an IR table needed to derive the field map. */
export interface FieldMapTable {
  name: string;
  columns: ReadonlyArray<{ name: string; sourceColumn?: string }>;
}

/**
 * Build the canonical `tablesByField` map from IR tables. Keys every
 * column by BOTH its Qlik source name (`sourceColumn`, when present) and
 * its DAX name (`name`). First writer wins on collision so real
 * source-column bindings are never clobbered by a later same-named DAX
 * column on another table.
 */
export function buildTablesByField(
  tables: ReadonlyArray<FieldMapTable>,
): TablesByField {
  const map: TablesByField = {};
  for (const t of tables) {
    for (const c of t.columns) {
      const ref: DaxColumnRef = { table: t.name, column: c.name };
      if (c.sourceColumn && !(c.sourceColumn in map)) {
        map[c.sourceColumn] = ref;
      }
      if (!(c.name in map)) {
        map[c.name] = ref;
      }
    }
  }
  return map;
}

/** Minimal shape of a persisted data mapping needed to derive the map. */
export interface FieldMapMapping {
  sourceField: string;
  targetField: string;
}

/**
 * Reconstruct `tablesByField` from persisted `data_mappings` + the single
 * output table name. VizShift emits a single-table import model, so every
 * mapped field lives on `tableName`. Keys by both the Qlik source field
 * and the DAX target column.
 */
export function buildTablesByFieldFromMappings(
  tableName: string,
  mappings: ReadonlyArray<FieldMapMapping>,
): TablesByField {
  const map: TablesByField = {};
  for (const m of mappings) {
    if (!m.targetField) continue;
    const ref: DaxColumnRef = { table: tableName, column: m.targetField };
    if (m.sourceField && !(m.sourceField in map)) {
      map[m.sourceField] = ref;
    }
    if (!(m.targetField in map)) {
      map[m.targetField] = ref;
    }
  }
  return map;
}

/**
 * Resolve a Qlik field name to its DAX `'Table'[Column]`. Returns `null`
 * when unmapped — callers must degrade honestly (skip the tuple), never
 * fabricate a `table=field` guess.
 */
export function resolveDaxColumn(
  tablesByField: TablesByField,
  qlikField: string,
): DaxColumnRef | null {
  if (qlikField in tablesByField) return tablesByField[qlikField];
  const trimmed = qlikField.trim();
  if (trimmed !== qlikField && trimmed in tablesByField) {
    return tablesByField[trimmed];
  }
  return null;
}

/** Enumerated real distinct values for one Qlik dimension field. */
export interface DimFieldValues {
  field: string;
  values: Array<string | number | null>;
}

/** Grand-total signature — an empty dimension tuple. */
export const TOTAL_SIGNATURE = "__total__";

/**
 * Human-readable, stable signature for a single-field dimension slice.
 * `Region='East'`, `Year=2024`, `Region=(null)`. This is what the
 * fidelity UI shows analysts, so it must round-trip legibly.
 */
export function makeDimSignature(
  field: string,
  value: string | number | null,
): string {
  if (value === null) return `${field}=(null)`;
  if (typeof value === "number") return `${field}=${value}`;
  return `${field}='${value}'`;
}

/**
 * Build the dimension tuples to sample, honouring the sampling budget.
 *
 * Always includes the `__total__` grand-total tuple first (the cheapest,
 * most-checked number). Then adds single-field slices — one tuple per
 * (dimension field × real value) — until the total cell count
 * (`measureCount × tupleCount`) would exceed `sampleCount`.
 *
 * Single-field slices (not the full multi-field cross-product) are the
 * honest v1: they answer "which slice diverged?" without requiring the
 * runner to enumerate co-occurring tuples from a real Qlik hypercube.
 */
export function buildDimensionTuples(args: {
  dimFieldValues: ReadonlyArray<DimFieldValues>;
  measureCount: number;
  sampleCount: number;
}): DimensionTuple[] {
  const tuples: DimensionTuple[] = [
    { signature: TOTAL_SIGNATURE, values: {} },
  ];
  if (args.measureCount <= 0 || args.sampleCount <= 0) return tuples;
  // Budget is expressed in comparator CELLS (one Qlik + one DAX eval per
  // measure × tuple). Cap total tuples so measures × tuples ≤ sampleCount;
  // the grand-total tuple counts against the budget.
  const maxTuples = Math.max(1, Math.floor(args.sampleCount / args.measureCount));
  const seen = new Set<string>([TOTAL_SIGNATURE]);
  outer: for (const f of args.dimFieldValues) {
    if (!f.field) continue;
    for (const v of f.values) {
      if (tuples.length >= maxTuples) break outer;
      const signature = makeDimSignature(f.field, v);
      if (seen.has(signature)) continue;
      seen.add(signature);
      tuples.push({ signature, values: { [f.field]: v } });
    }
  }
  return tuples;
}
