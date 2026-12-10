// Forward-only migration contract harness (Task #138).
//
// Closes the gap between the migration ledger (Task #72) and canary:
// a forward-only migration that drops a column or narrows a type the
// PREVIOUS release still reads will compile, pass tests against the
// CURRENT branch's tests, ship, and then explode at canary because
// the previous-release pods are still running and still issue the old
// query. "Fail at canary" is too late for a HIPAA workload.
//
// Approach: at every release we snapshot the SHAPE of the schema that
// the previous release's read-paths depend on (table + column +
// nullability + coarse type class). The snapshot is committed under
// `migration-contracts/<release-tag>.json`. On every CI run AND every
// `npm run db:push` the runner verifies the live schema still
// satisfies the most-recent baseline contract. A break fails CI with
// the offending table/column AND the most-likely offending migration
// filename (string-grepped for `DROP COLUMN <col>` / `DROP TABLE
// <table>` / `ALTER COLUMN <col>` against the migrations on disk).
//
// Usage:
//   # Snapshot the current live schema as the baseline for a release
//   MSSQL_CONNECTION_STRING="..." \
//     npx tsx scripts/migration-contract.ts snapshot --release=v1.4.0
//
//   # Verify the live schema still satisfies the most-recent baseline
//   MSSQL_CONNECTION_STRING="..." \
//     npx tsx scripts/migration-contract.ts verify
//
//   # Verify against an explicit baseline file
//   MSSQL_CONNECTION_STRING="..." \
//     npx tsx scripts/migration-contract.ts verify --baseline=migration-contracts/v1.4.0.json
//
// Exit codes:
//   0  contract satisfied (or snapshot written)
//   1  bad arguments / IO failure
//   2  contract break (column dropped, type/nullability narrowed,
//      table dropped) — STDERR carries one bullet per break with the
//      suggested offending migration filename.

import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sql, type Kysely } from "kysely";

export const CONTRACT_DIR = join(process.cwd(), "migration-contracts");
export const MIGRATIONS_DIR = join(process.cwd(), "migrations", "mssql");

/** Coarse type classes — narrow enough to catch real breaks (text →
 *  int) but tolerant of width changes (NVARCHAR(255) → NVARCHAR(MAX))
 *  that don't break read-path queries. */
export type TypeClass =
  | "text"
  | "int"
  | "decimal"
  | "boolean"
  | "datetime"
  | "binary"
  | "uniqueidentifier"
  | "unknown";

export interface ContractColumn {
  name: string;
  typeClass: TypeClass;
  nullable: boolean;
}

/** Referential action on a foreign key, normalized to the SQL Server
 *  `delete_referential_action_desc` / `update_referential_action_desc`
 *  string set. Demotion (CASCADE → NO_ACTION / SET_NULL) breaks any
 *  previous-release call site that relied on automatic cleanup, so
 *  any change in either direction is a contract break. */
export type ReferentialAction = "NO_ACTION" | "CASCADE" | "SET_NULL" | "SET_DEFAULT";

export interface ContractForeignKey {
  /** FK constraint name, used as the diff key and to identify the
   *  exact constraint that drifted. */
  name: string;
  /** Single-column FKs only (matches every FK in the codebase as of
   *  baseline v0.1.0). Multi-column FKs would need a column array. */
  column: string;
  refTable: string;
  refColumn: string;
  onDelete: ReferentialAction;
  onUpdate: ReferentialAction;
}

export interface ContractTable {
  name: string;
  columns: ContractColumn[];
  /** Optional so old baselines without FK data still verify. */
  foreignKeys?: ContractForeignKey[];
}

export interface Contract {
  /** Free-text release tag — informational, used in error messages. */
  release: string;
  /** ISO-8601 capture timestamp — informational. */
  capturedAt: string;
  tables: ContractTable[];
}

export interface ContractBreak {
  kind:
    | "missing_table"
    | "missing_column"
    | "type_changed"
    | "nullable_widened"
    | "fk_dropped"
    | "fk_demoted"
    | "fk_retargeted";
  table: string;
  column?: string;
  /** FK constraint name when the break is FK-class. */
  fkName?: string;
  expected?: string;
  actual?: string;
  /** Best-guess offending migration filename, or null if none matched. */
  suspectedMigration: string | null;
}

/** Pure: classify a sys.types name into a coarse class the contract
 *  cares about. SQL Server returns the system-type name (e.g. `nvarchar`,
 *  `bigint`, `datetime2`); user-defined types fall through to "unknown". */
export function classifyType(systemTypeName: string): TypeClass {
  const t = systemTypeName.toLowerCase();
  if (t === "uniqueidentifier") return "uniqueidentifier";
  if (t === "bit") return "boolean";
  if (t === "tinyint" || t === "smallint" || t === "int" || t === "bigint") return "int";
  if (t === "decimal" || t === "numeric" || t === "money" || t === "smallmoney" ||
      t === "float" || t === "real") return "decimal";
  if (t === "date" || t === "datetime" || t === "datetime2" || t === "datetimeoffset" ||
      t === "smalldatetime" || t === "time") return "datetime";
  if (t === "binary" || t === "varbinary" || t === "image" || t === "rowversion" ||
      t === "timestamp") return "binary";
  if (t === "char" || t === "nchar" || t === "varchar" || t === "nvarchar" ||
      t === "text" || t === "ntext" || t === "xml" || t === "sysname") return "text";
  return "unknown";
}

/** Pure: diff a baseline contract against an actual snapshot of the
 *  live schema. Returns one break per dropped/narrowed item. */
export function diffContract(
  baseline: Contract,
  actual: Contract,
  migrationFiles: { filename: string; body: string }[] = [],
): ContractBreak[] {
  const actualByTable = new Map(actual.tables.map((t) => [t.name.toLowerCase(), t]));
  const breaks: ContractBreak[] = [];
  for (const expectedTable of baseline.tables) {
    const tableKey = expectedTable.name.toLowerCase();
    const actualTable = actualByTable.get(tableKey);
    if (!actualTable) {
      breaks.push({
        kind: "missing_table",
        table: expectedTable.name,
        suspectedMigration: findOffendingMigration(
          { kind: "missing_table", table: expectedTable.name },
          migrationFiles,
        ),
      });
      continue;
    }
    const actualByCol = new Map(
      actualTable.columns.map((c) => [c.name.toLowerCase(), c]),
    );
    for (const expectedCol of expectedTable.columns) {
      const actualCol = actualByCol.get(expectedCol.name.toLowerCase());
      if (!actualCol) {
        breaks.push({
          kind: "missing_column",
          table: expectedTable.name,
          column: expectedCol.name,
          suspectedMigration: findOffendingMigration(
            { kind: "missing_column", table: expectedTable.name, column: expectedCol.name },
            migrationFiles,
          ),
        });
        continue;
      }
      // Type narrowing — text→int (or any class change) breaks reads.
      // "unknown" is wildcard-tolerant in BOTH directions to avoid false
      // positives on user-defined types or sys.types we don't classify.
      if (
        expectedCol.typeClass !== "unknown" &&
        actualCol.typeClass !== "unknown" &&
        expectedCol.typeClass !== actualCol.typeClass
      ) {
        breaks.push({
          kind: "type_changed",
          table: expectedTable.name,
          column: expectedCol.name,
          expected: expectedCol.typeClass,
          actual: actualCol.typeClass,
          suspectedMigration: findOffendingMigration(
            { kind: "type_changed", table: expectedTable.name, column: expectedCol.name },
            migrationFiles,
          ),
        });
      }
      // Nullability widening — NOT NULL → NULL breaks read-paths that
      // rely on the column being present (e.g. WHERE col = X collapsing
      // to false on NULL). Narrowing (NULL → NOT NULL) is not a read
      // break and is allowed.
      if (!expectedCol.nullable && actualCol.nullable) {
        breaks.push({
          kind: "nullable_widened",
          table: expectedTable.name,
          column: expectedCol.name,
          expected: "NOT NULL",
          actual: "NULL",
          suspectedMigration: findOffendingMigration(
            { kind: "nullable_widened", table: expectedTable.name, column: expectedCol.name },
            migrationFiles,
          ),
        });
      }
    }
    // ── Foreign-key contract ────────────────────────────────────────
    // FK demotion (CASCADE → NO_ACTION) is the canonical "silent break
    // at canary" failure mode: previous-release code that DELETEs a
    // parent row expecting child rows to cascade will start raising FK
    // violations. Same shape for retargeting (refTable/refColumn drift)
    // and outright drop. Tables without `foreignKeys` in the baseline
    // skip this check (back-compat with pre-FK baselines).
    if (expectedTable.foreignKeys && expectedTable.foreignKeys.length > 0) {
      const actualFkByName = new Map(
        (actualTable.foreignKeys ?? []).map((f) => [f.name.toLowerCase(), f]),
      );
      for (const expectedFk of expectedTable.foreignKeys) {
        const actualFk = actualFkByName.get(expectedFk.name.toLowerCase());
        if (!actualFk) {
          breaks.push({
            kind: "fk_dropped",
            table: expectedTable.name,
            column: expectedFk.column,
            fkName: expectedFk.name,
            suspectedMigration: findOffendingMigration(
              { kind: "fk_dropped", table: expectedTable.name, fkName: expectedFk.name },
              migrationFiles,
            ),
          });
          continue;
        }
        if (
          actualFk.refTable.toLowerCase() !== expectedFk.refTable.toLowerCase() ||
          actualFk.refColumn.toLowerCase() !== expectedFk.refColumn.toLowerCase()
        ) {
          breaks.push({
            kind: "fk_retargeted",
            table: expectedTable.name,
            column: expectedFk.column,
            fkName: expectedFk.name,
            expected: `${expectedFk.refTable}.${expectedFk.refColumn}`,
            actual: `${actualFk.refTable}.${actualFk.refColumn}`,
            suspectedMigration: findOffendingMigration(
              { kind: "fk_retargeted", table: expectedTable.name, fkName: expectedFk.name },
              migrationFiles,
            ),
          });
        }
        if (
          actualFk.onDelete !== expectedFk.onDelete ||
          actualFk.onUpdate !== expectedFk.onUpdate
        ) {
          breaks.push({
            kind: "fk_demoted",
            table: expectedTable.name,
            column: expectedFk.column,
            fkName: expectedFk.name,
            expected: `ON DELETE ${expectedFk.onDelete} / ON UPDATE ${expectedFk.onUpdate}`,
            actual: `ON DELETE ${actualFk.onDelete} / ON UPDATE ${actualFk.onUpdate}`,
            suspectedMigration: findOffendingMigration(
              { kind: "fk_demoted", table: expectedTable.name, fkName: expectedFk.name },
              migrationFiles,
            ),
          });
        }
      }
    }
  }
  return breaks;
}

/** Pure: best-guess which migration file caused a break by string-
 *  matching DROP/ALTER patterns in each migration body. Returns the
 *  newest matching filename (lex-greatest) since that's the most
 *  recent change that could be culpable. */
export function findOffendingMigration(
  brk: { kind: ContractBreak["kind"]; table: string; column?: string; fkName?: string },
  migrationFiles: { filename: string; body: string }[],
): string | null {
  const matches = migrationFiles.filter(({ body }) => {
    const b = body.toLowerCase();
    const tbl = brk.table.toLowerCase();
    if (brk.kind === "missing_table") {
      return b.includes(`drop table ${tbl}`) || b.includes(`drop table [${tbl}]`) ||
        b.includes(`drop table dbo.${tbl}`) || b.includes(`drop table [dbo].[${tbl}]`);
    }
    if (brk.kind === "fk_dropped" || brk.kind === "fk_demoted" || brk.kind === "fk_retargeted") {
      const fk = brk.fkName?.toLowerCase() ?? "";
      // Match the FK by constraint name when present; otherwise fall
      // back to "any DROP/ADD CONSTRAINT touching this table" so the
      // greppy heuristic still surfaces a candidate.
      if (fk && (b.includes(`drop constraint ${fk}`) || b.includes(`drop constraint [${fk}]`))) {
        return true;
      }
      return (
        (b.includes(tbl) || b.includes(`[${tbl}]`)) &&
        (b.includes("drop constraint") || b.includes("add constraint"))
      );
    }
    if (!brk.column) return false;
    const col = brk.column.toLowerCase();
    if (brk.kind === "missing_column") {
      return (
        b.includes(`drop column ${col}`) ||
        b.includes(`drop column [${col}]`) ||
        b.includes(`drop table ${tbl}`) ||
        b.includes(`drop table [${tbl}]`)
      );
    }
    if (brk.kind === "type_changed" || brk.kind === "nullable_widened") {
      return (
        (b.includes(tbl) || b.includes(`[${tbl}]`)) &&
        (b.includes(`alter column ${col}`) || b.includes(`alter column [${col}]`))
      );
    }
    return false;
  });
  if (matches.length === 0) return null;
  return matches.sort((a, b) => a.filename.localeCompare(b.filename)).at(-1)!.filename;
}

/** Pure: parse a baseline filename of the shape `[v]MAJOR.MINOR.PATCH[-tag].json`
 *  into a `[major, minor, patch]` tuple. Anything non-conforming returns
 *  null and the caller falls back to lex order. Avoids the
 *  `v1.10.0 < v1.2.0` lex-sort footgun in the reviewer's note. */
export function parseSemverFromFilename(filename: string): [number, number, number] | null {
  const m = filename.match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Pure: pick the newest baseline filename from a list. Semver-tagged
 *  files (`v1.10.0.json`) sort numerically; non-semver files fall back
 *  to lex; semver always wins over non-semver since a tagged release
 *  is the operator-blessed baseline. */
export function pickLatestBaselineFilename(filenames: string[]): string | null {
  if (filenames.length === 0) return null;
  const semver: { name: string; v: [number, number, number] }[] = [];
  const lex: string[] = [];
  for (const f of filenames) {
    const v = parseSemverFromFilename(f);
    if (v) semver.push({ name: f, v });
    else lex.push(f);
  }
  if (semver.length > 0) {
    return semver.sort((a, b) =>
      a.v[0] - b.v[0] || a.v[1] - b.v[1] || a.v[2] - b.v[2],
    ).at(-1)!.name;
  }
  return lex.sort().at(-1)!;
}

/** Reads `migration-contracts/*.json` and returns the latest baseline,
 *  picked by `pickLatestBaselineFilename` (semver-first, lex fallback).
 *  Returns null if the dir is empty or missing. */
export function loadLatestBaseline(dir: string = CONTRACT_DIR): Contract | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const pick = pickLatestBaselineFilename(files);
  if (!pick) return null;
  return JSON.parse(readFileSync(join(dir, pick), "utf8")) as Contract;
}

export function loadMigrationFilesForGrep(
  dir: string = MIGRATIONS_DIR,
): { filename: string; body: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort()
    .map((filename) => ({
      filename,
      body: readFileSync(join(dir, filename), "utf8"),
    }));
}

/** Introspects the live schema for the named tables and returns a
 *  Contract. Tables not present in `tableNames` are ignored, so the
 *  snapshot is scoped to whatever the previous release actually read
 *  from (avoids snapshotting noise from internal/transient tables). */
export async function snapshotLiveSchema<DB>(
  db: Kysely<DB>,
  release: string,
  tableNames: string[],
): Promise<Contract> {
  const lower = tableNames.map((n) => n.toLowerCase());
  if (lower.length === 0) {
    // Defensive: an empty `IN (...)` clause is invalid T-SQL, and
    // `sql.join([])` would render it. Returning an empty contract is
    // structurally honest — there are no tables to compare.
    return { release, capturedAt: new Date().toISOString(), tables: [] };
  }
  const rows = await sql<{
    table_name: string;
    column_name: string;
    type_name: string;
    is_nullable: number;
    column_id: number;
  }>`
    SELECT
      LOWER(t.name)                    AS table_name,
      c.name                           AS column_name,
      LOWER(typ.name)                  AS type_name,
      CAST(c.is_nullable AS int)       AS is_nullable,
      c.column_id                      AS column_id
    FROM sys.tables t
    JOIN sys.columns c    ON c.object_id = t.object_id
    JOIN sys.types   typ  ON typ.user_type_id = c.user_type_id
    WHERE LOWER(t.name) IN (${sql.join(lower)})
    ORDER BY t.name, c.column_id
  `.execute(db);
  const grouped = new Map<string, ContractColumn[]>();
  for (const r of rows.rows) {
    if (!grouped.has(r.table_name)) grouped.set(r.table_name, []);
    grouped.get(r.table_name)!.push({
      name: r.column_name,
      typeClass: classifyType(r.type_name),
      nullable: r.is_nullable === 1,
    });
  }
  // FK metadata for the same table set. One row per FK constraint
  // (single-column only — multi-column FKs would land as multiple
  // rows with the same FK name, which we'd need to roll up; baseline
  // v0.1.0 has no multi-column FKs).
  const fkRows = await sql<{
    fk_name: string;
    table_name: string;
    column_name: string;
    ref_table: string;
    ref_column: string;
    delete_action: string;
    update_action: string;
  }>`
    SELECT
      fk.name                                    AS fk_name,
      LOWER(parent_t.name)                       AS table_name,
      parent_c.name                              AS column_name,
      LOWER(ref_t.name)                          AS ref_table,
      ref_c.name                                 AS ref_column,
      fk.delete_referential_action_desc          AS delete_action,
      fk.update_referential_action_desc          AS update_action
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.tables   parent_t ON parent_t.object_id = fk.parent_object_id
    JOIN sys.columns  parent_c ON parent_c.object_id = fkc.parent_object_id
                              AND parent_c.column_id  = fkc.parent_column_id
    JOIN sys.tables   ref_t    ON ref_t.object_id = fk.referenced_object_id
    JOIN sys.columns  ref_c    ON ref_c.object_id = fkc.referenced_object_id
                              AND ref_c.column_id  = fkc.referenced_column_id
    WHERE LOWER(parent_t.name) IN (${sql.join(lower)})
    ORDER BY parent_t.name, fk.name
  `.execute(db);
  const fksByTable = new Map<string, ContractForeignKey[]>();
  for (const r of fkRows.rows) {
    if (!fksByTable.has(r.table_name)) fksByTable.set(r.table_name, []);
    fksByTable.get(r.table_name)!.push({
      name: r.fk_name,
      column: r.column_name,
      refTable: r.ref_table,
      refColumn: r.ref_column,
      onDelete: r.delete_action.replace(/_/g, "_") as ReferentialAction,
      onUpdate: r.update_action.replace(/_/g, "_") as ReferentialAction,
    });
  }
  const tables: ContractTable[] = Array.from(grouped.entries())
    .map(([name, columns]) => ({
      name,
      columns,
      foreignKeys: fksByTable.get(name) ?? [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { release, capturedAt: new Date().toISOString(), tables };
}

export function formatBreaks(breaks: ContractBreak[]): string {
  if (breaks.length === 0) return "Contract satisfied.";
  const lines = [
    `CONTRACT BREAK — ${breaks.length} read-path${breaks.length === 1 ? "" : "s"} broken by current schema:`,
    "",
  ];
  for (const b of breaks) {
    const where = b.column ? `${b.table}.${b.column}` : b.table;
    let detail = `  - ${b.kind}: ${where}`;
    if (b.expected && b.actual) detail += ` (was ${b.expected}, now ${b.actual})`;
    lines.push(detail);
    if (b.suspectedMigration) {
      lines.push(`      suspected migration: ${b.suspectedMigration}`);
      lines.push(`      → if this break is intentional, ship a compatibility shim or stage the rollout`);
      lines.push(`        per docs/migrations.md → "Cutover-safe migrations".`);
    } else {
      lines.push(`      no DROP/ALTER pattern found in migrations/mssql/* — check for renames`);
      lines.push(`      or for a missed apply (npm run db:push).`);
    }
  }
  return lines.join("\n");
}

// ───────────────────────────────────────────────────────────── CLI entry
async function main(): Promise<void> {
  const [, , mode, ...rest] = process.argv;
  if (mode !== "snapshot" && mode !== "verify") {
    console.error("usage: migration-contract.ts <snapshot|verify> [--release=<tag>] [--baseline=<file>]");
    process.exit(1);
  }
  const args = Object.fromEntries(
    rest.map((a) => {
      const m = a.match(/^--([^=]+)=(.*)$/);
      return m ? [m[1], m[2]] : [a.replace(/^--/, ""), "true"];
    }),
  ) as Record<string, string>;

  const { db } = await import("../server/db.mssql");
  try {
    if (mode === "snapshot") {
      const release = args.release ?? `dev-${Date.now()}`;
      const baseline = loadLatestBaseline();
      // Snapshot the SAME tables the existing baseline tracks; if no
      // baseline exists yet, snapshot the curated bootstrap set so the
      // first run produces a usable baseline.
      const tableNames = baseline?.tables.map((t) => t.name) ?? BOOTSTRAP_TABLES;
      const snap = await snapshotLiveSchema(db, release, tableNames);
      const out = join(CONTRACT_DIR, `${release}.json`);
      writeFileSync(out, JSON.stringify(snap, null, 2) + "\n", "utf8");
      console.log(`Wrote ${out} (${snap.tables.length} tables, ${snap.tables.reduce((n, t) => n + t.columns.length, 0)} columns).`);
    } else {
      const baseline = args.baseline
        ? (JSON.parse(readFileSync(args.baseline, "utf8")) as Contract)
        : loadLatestBaseline();
      if (!baseline) {
        console.error("No baseline found under migration-contracts/ — run with `snapshot --release=<tag>` first.");
        process.exit(1);
      }
      const tableNames = baseline.tables.map((t) => t.name);
      const actual = await snapshotLiveSchema(db, "live", tableNames);
      const breaks = diffContract(baseline, actual, loadMigrationFilesForGrep());
      if (breaks.length > 0) {
        // Reviewer-flagged: emit break details on STDERR so failure
        // text matches the documented behavior and CI log scrapers
        // can grep stderr for breakage. STDOUT stays for the all-clear.
        console.error(formatBreaks(breaks));
        process.exit(2);
      }
      console.log(formatBreaks(breaks));
    }
  } finally {
    await db.destroy();
  }
}

/** Initial curated set of tables the previous release reads from.
 *  Used ONLY when `migration-contracts/` is empty (first snapshot).
 *  Once a baseline exists, subsequent snapshots reuse the baseline's
 *  table set so the contract surface only grows when an operator
 *  intentionally adds a table to the next release's baseline. */
export const BOOTSTRAP_TABLES = [
  "users",
  "conversion_jobs",
  "audit_logs",
  "validation_results",
  "data_mappings",
  "app_settings",
  "conversion_approvals",
];

if (process.argv[1] && /migration-contract\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exit(1);
  });
}
