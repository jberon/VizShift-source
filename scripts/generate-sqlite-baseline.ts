// Generates the SQLite baseline schema by introspecting the LIVE, fully
// migrated SQL Server catalog (sys.* views) and translating it to SQLite DDL.
//
// Why generate instead of hand-porting migrations/mssql/*.sql?
//   * 48 forward migrations × 66 tables of net effect is exactly the kind of
//     mechanical translation where hand-drift is guaranteed. The live catalog
//     IS the net effect — introspecting it cannot miss an ALTER.
//   * The output is deterministic (stable ordering everywhere), so re-running
//     against the same catalog produces a byte-identical file, and schema
//     changes show up as reviewable diffs.
//
// What it emits:
//   1. migrations/sqlite/0001_initial.sql        — full baseline DDL
//   2. shared/sqliteColumnMeta.generated.ts      — timestamp/boolean column
//      metadata the SQLite runtime uses to convert values at the Kysely
//      boundary (better-sqlite3 has no per-column type parsers).
//
// Honesty rule: anything this script cannot translate with certainty is a
// hard FAILURE listing the exact construct — never a silent drop or a guess.
//
// Usage (requires a reachable, fully-migrated SQL Server):
//   MSSQL_CONNECTION_STRING="..." npx tsx scripts/generate-sqlite-baseline.ts
//
// Exit codes: 0 ok, 1 untranslatable constructs (listed on stderr).

import "../server/loadEnv"; // FIRST — standalone tsx scripts must load .env themselves
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "kysely";
import { db } from "../server/db.mssql";

const OUT_SQL = join(process.cwd(), "migrations", "sqlite", "0001_initial.sql");
const OUT_META = join(process.cwd(), "shared", "sqliteColumnMeta.generated.ts");

/** Tables that must NOT be part of the app baseline. The migration ledger is
 *  bootstrapped by the runner itself (mirroring scripts/mssql-migrate.ts). */
const EXCLUDED_TABLES = new Set(["__schema_migrations"]);

/** SQLite expression producing a lowercase RFC-4122 v4 UUID — the SQLite
 *  counterpart of MSSQL's DEFAULT NEWID(). tedious returns NEWID() values
 *  uppercase; better-sqlite3 will return these lowercase. Uniqueness and FK
 *  integrity are unaffected (each provider is internally consistent), and no
 *  code path compares IDs across providers. */
const UUID_V4_SQL =
  "(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || " +
  "substr(lower(hex(randomblob(2))),2) || '-' || " +
  "substr('89ab', 1 + (abs(random()) % 4), 1) || " +
  "substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))))";

/** UTC ISO-8601 with milliseconds and trailing Z — matches what
 *  `new Date().toISOString()` produces, so DB-generated and app-generated
 *  timestamps are lexicographically comparable in the same column. */
const NOW_UTC_SQL = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

interface ColumnRow {
  table_name: string;
  column_name: string;
  column_id: number;
  type_name: string;
  max_length: number;
  precision: number;
  scale: number;
  is_nullable: number | boolean;
  is_identity: number | boolean;
  default_definition: string | null;
}

interface PkUqRow {
  table_name: string;
  index_name: string;
  is_primary_key: number | boolean;
  is_unique_constraint: number | boolean;
  is_unique: number | boolean;
  has_filter: number | boolean;
  filter_definition: string | null;
  column_name: string;
  key_ordinal: number;
  is_descending_key: number | boolean;
  is_included_column: number | boolean;
}

interface FkRow {
  fk_name: string;
  table_name: string;
  column_name: string;
  ref_table: string;
  ref_column: string;
  delete_action: string;
  update_action: string;
  ordinal: number;
}

interface CheckRow {
  table_name: string;
  constraint_name: string;
  definition: string;
}

const failures: string[] = [];
function fail(msg: string): void {
  failures.push(msg);
}

function truthy(v: number | boolean): boolean {
  return v === true || v === 1;
}

// ─── Type translation ────────────────────────────────────────────────────────

const TIMESTAMP_TYPES = new Set(["datetime2", "datetime", "datetimeoffset", "date", "time", "smalldatetime"]);

function sqliteType(t: ColumnRow): string {
  const ty = t.type_name.toLowerCase();
  switch (ty) {
    case "nvarchar":
    case "varchar":
    case "nchar":
    case "char":
    case "text":
    case "ntext":
    case "sysname":
    case "uniqueidentifier":
      return "TEXT";
    case "int":
    case "bigint":
    case "smallint":
    case "tinyint":
    case "bit":
      return "INTEGER";
    case "datetime2":
    case "datetime":
    case "smalldatetime":
    case "datetimeoffset":
    case "date":
    case "time":
      return "TEXT"; // ISO-8601 UTC strings; see sqliteColumnMeta for read-side conversion
    case "float":
    case "real":
      return "REAL";
    case "decimal":
    case "numeric":
    case "money":
      return "NUMERIC";
    case "varbinary":
    case "binary":
    case "image":
      return "BLOB";
    default:
      fail(`UNMAPPED TYPE: ${t.table_name}.${t.column_name} has SQL Server type '${t.type_name}'`);
      return `/* UNMAPPED:${t.type_name} */ TEXT`;
  }
}

// ─── Default-expression translation ──────────────────────────────────────────

/** MSSQL stores default definitions wrapped in parens: `(newid())`, `('x')`,
 *  `((0))`. Strip only BALANCED outer layers. */
function unwrapParens(s: string): string {
  let out = s.trim();
  while (out.startsWith("(") && out.endsWith(")")) {
    // ensure the outer parens actually match each other
    let depth = 0;
    let matches = true;
    for (let i = 0; i < out.length; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") {
        depth--;
        if (depth === 0 && i < out.length - 1) {
          matches = false;
          break;
        }
      }
    }
    if (!matches) break;
    out = out.slice(1, -1).trim();
  }
  return out;
}

function translateDefault(tbl: string, col: string, def: string): string | null {
  const inner = unwrapParens(def);
  const lower = inner.toLowerCase();
  if (lower === "newid()") return UUID_V4_SQL;
  if (lower === "sysutcdatetime()" || lower === "getutcdate()" || lower === "getdate()") return NOW_UTC_SQL;
  if (lower === "sysdatetimeoffset()") return NOW_UTC_SQL; // offset info intentionally normalized to UTC
  // N'string' or 'string' literals
  const strMatch = inner.match(/^N?'((?:[^']|'')*)'$/i);
  if (strMatch) return `'${strMatch[1]}'`;
  // bare numeric literal
  if (/^-?\d+(\.\d+)?$/.test(inner)) return inner;
  fail(`UNTRANSLATED DEFAULT: ${tbl}.${col} DEFAULT ${def}`);
  return null;
}

// ─── CHECK-constraint translation ────────────────────────────────────────────

/** Functions permitted to appear in translated CHECK definitions. Anything
 *  else fails the run for manual review. */
const CHECK_FN_ALLOWLIST = new Set(["json_valid", "length", "upper", "lower", "abs", "coalesce", "nullif"]);

/** SQL keywords that can legitimately precede `(` in a CHECK definition —
 *  `x IS NULL OR ([y]='a' OR [y]='b')` — and must not be mistaken for
 *  function calls by the validator. */
const CHECK_KEYWORDS = new Set([
  "or", "and", "not", "in", "is", "null", "like", "between",
  "case", "when", "then", "else", "end", "exists",
]);

function translateCheck(tbl: string, name: string, def: string): string | null {
  let out = def;
  // [identifier] → identifier (all our identifiers are snake_case-safe)
  out = out.replace(/\[([A-Za-z0-9_]+)\]/g, "$1");
  // isjson(x)=1 (any paren nesting of the 1) → json_valid(x). NOTE: SQLite's
  // json_valid also accepts JSON scalars where ISJSON=1 requires object/array
  // — strictly LOOSER, so no valid MSSQL row is ever rejected under SQLite.
  out = out.replace(/isjson\(/gi, "json_valid(");
  out = out.replace(/len\(/gi, "length(");
  // N'literal' → 'literal'
  out = out.replace(/N'((?:[^']|'')*)'/g, "'$1'");
  // Validate: any remaining function call must be allowlisted
  for (const m of out.matchAll(/([a-z_]+)\s*\(/gi)) {
    const fn = m[1].toLowerCase();
    if (CHECK_KEYWORDS.has(fn)) continue; // keyword before a paren group, not a call
    if (!CHECK_FN_ALLOWLIST.has(fn)) {
      fail(`UNTRANSLATED CHECK: ${tbl} constraint ${name} uses function '${fn}': ${def}`);
      return null;
    }
  }
  return out;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const columns = (
    await sql<ColumnRow>`
      SELECT
        t.name  AS table_name,
        c.name  AS column_name,
        c.column_id,
        ty.name AS type_name,
        c.max_length, c.precision, c.scale,
        c.is_nullable, c.is_identity,
        dc.definition AS default_definition
      FROM sys.tables t
      JOIN sys.columns c ON c.object_id = t.object_id
      JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
      WHERE t.is_ms_shipped = 0
      ORDER BY t.name, c.column_id
    `.execute(db)
  ).rows.filter((r) => !EXCLUDED_TABLES.has(r.table_name));

  const indexCols = (
    await sql<PkUqRow>`
      SELECT
        t.name AS table_name,
        i.name AS index_name,
        i.is_primary_key, i.is_unique_constraint, i.is_unique,
        i.has_filter, i.filter_definition,
        c.name AS column_name,
        ic.key_ordinal, ic.is_descending_key, ic.is_included_column
      FROM sys.tables t
      JOIN sys.indexes i ON i.object_id = t.object_id AND i.type > 0 AND i.is_disabled = 0
      JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE t.is_ms_shipped = 0
      ORDER BY t.name, i.name, ic.is_included_column, ic.key_ordinal, c.name
    `.execute(db)
  ).rows.filter((r) => !EXCLUDED_TABLES.has(r.table_name));

  const fks = (
    await sql<FkRow>`
      SELECT
        fk.name AS fk_name,
        tp.name AS table_name,
        cp.name AS column_name,
        tr.name AS ref_table,
        cr.name AS ref_column,
        fk.delete_referential_action_desc AS delete_action,
        fk.update_referential_action_desc AS update_action,
        fkc.constraint_column_id AS ordinal
      FROM sys.foreign_keys fk
      JOIN sys.tables tp ON tp.object_id = fk.parent_object_id
      JOIN sys.tables tr ON tr.object_id = fk.referenced_object_id
      JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
      JOIN sys.columns cp ON cp.object_id = fkc.parent_object_id AND cp.column_id = fkc.parent_column_id
      JOIN sys.columns cr ON cr.object_id = fkc.referenced_object_id AND cr.column_id = fkc.referenced_column_id
      ORDER BY tp.name, fk.name, fkc.constraint_column_id
    `.execute(db)
  ).rows.filter((r) => !EXCLUDED_TABLES.has(r.table_name));

  const checks = (
    await sql<CheckRow>`
      SELECT t.name AS table_name, cc.name AS constraint_name, cc.definition
      FROM sys.check_constraints cc
      JOIN sys.tables t ON t.object_id = cc.parent_object_id
      WHERE cc.is_disabled = 0
      ORDER BY t.name, cc.name
    `.execute(db)
  ).rows.filter((r) => !EXCLUDED_TABLES.has(r.table_name));

  // Group by table
  const tables = [...new Set(columns.map((c) => c.table_name))].sort();
  const colsByTable = new Map<string, ColumnRow[]>();
  for (const c of columns) {
    const arr = colsByTable.get(c.table_name) ?? [];
    arr.push(c);
    colsByTable.set(c.table_name, arr);
  }

  // PK map: table → ordered key column names (from the PK index)
  const pkByTable = new Map<string, { cols: string[]; viaIdentity: boolean }>();
  for (const t of tables) {
    const pkRows = indexCols
      .filter((r) => r.table_name === t && truthy(r.is_primary_key) && !truthy(r.is_included_column))
      .sort((a, b) => a.key_ordinal - b.key_ordinal);
    if (pkRows.length > 0) {
      pkByTable.set(t, { cols: pkRows.map((r) => r.column_name), viaIdentity: false });
    }
  }

  // FK map: table → grouped constraints
  interface FkGroup { name: string; cols: string[]; refTable: string; refCols: string[]; del: string; upd: string }
  const fksByTable = new Map<string, FkGroup[]>();
  for (const r of fks) {
    const arr = fksByTable.get(r.table_name) ?? [];
    let g = arr.find((x) => x.name === r.fk_name);
    if (!g) {
      g = { name: r.fk_name, cols: [], refTable: r.ref_table, refCols: [], del: r.delete_action, upd: r.update_action };
      arr.push(g);
    }
    g.cols.push(r.column_name);
    g.refCols.push(r.ref_column);
    fksByTable.set(r.table_name, arr);
  }

  // Column metadata for the runtime conversion layer
  const timestampCols = new Map<string, Set<string>>(); // column name → set of tables (collision detection)
  const booleanCols = new Map<string, Set<string>>();
  for (const c of columns) {
    const ty = c.type_name.toLowerCase();
    if (TIMESTAMP_TYPES.has(ty)) {
      const s = timestampCols.get(c.column_name) ?? new Set();
      s.add(c.table_name);
      timestampCols.set(c.column_name, s);
    }
    if (ty === "bit") {
      const s = booleanCols.get(c.column_name) ?? new Set();
      s.add(c.table_name);
      booleanCols.set(c.column_name, s);
    }
  }
  // Collision check: a column NAME that is a timestamp in one table must not
  // be a non-timestamp elsewhere (the runtime converts by column name).
  for (const [name, tbls] of timestampCols) {
    const conflicting = columns.filter(
      (c) => c.column_name === name && !TIMESTAMP_TYPES.has(c.type_name.toLowerCase()),
    );
    if (conflicting.length > 0) {
      fail(
        `TIMESTAMP NAME COLLISION: column '${name}' is a timestamp in [${[...tbls].join(", ")}] but ` +
          `non-timestamp in [${conflicting.map((c) => c.table_name).join(", ")}] — runtime conversion is by column name`,
      );
    }
  }
  for (const [name, tbls] of booleanCols) {
    const conflicting = columns.filter(
      (c) => c.column_name === name && c.type_name.toLowerCase() !== "bit",
    );
    if (conflicting.length > 0) {
      fail(
        `BOOLEAN NAME COLLISION: column '${name}' is BIT in [${[...tbls].join(", ")}] but ` +
          `non-BIT in [${conflicting.map((c) => c.table_name).join(", ")}]`,
      );
    }
  }

  // ─── Emit DDL ──────────────────────────────────────────────────────────────
  const lines: string[] = [];
  lines.push("-- =====================================================================");
  lines.push("-- VizShift — SQLite baseline schema");
  lines.push("-- =====================================================================");
  lines.push("-- GENERATED by scripts/generate-sqlite-baseline.ts from the live,");
  lines.push("-- fully-migrated SQL Server catalog. Do not hand-edit casually — ");
  lines.push("-- regenerate against a migrated MSSQL instance and diff instead.");
  lines.push("--");
  lines.push("-- Type translations (MSSQL → SQLite):");
  lines.push("--   UNIQUEIDENTIFIER DEFAULT NEWID()  → TEXT DEFAULT (uuid-v4 expression, lowercase)");
  lines.push("--   NVARCHAR(n|MAX)                   → TEXT");
  lines.push("--   DATETIME2/DATETIMEOFFSET/DATETIME → TEXT (UTC ISO-8601 'YYYY-MM-DDTHH:MM:SS.SSSZ')");
  lines.push("--   INT/BIGINT/BIT                    → INTEGER");
  lines.push("--   INT IDENTITY(1,1) PRIMARY KEY     → INTEGER PRIMARY KEY AUTOINCREMENT");
  lines.push("--   FLOAT                             → REAL");
  lines.push("--   ISJSON(x)=1 CHECK                 → json_valid(x) (strictly looser: scalars pass)");
  lines.push("--");
  lines.push("-- FK ON DELETE actions are ported verbatim from MSSQL — including the");
  lines.push("-- NO ACTION demotions MSSQL forced on multi-cascade-path children —");
  lines.push("-- so storage-layer cleanup logic behaves identically on both providers.");
  lines.push("-- =====================================================================");
  lines.push("");

  const usedIndexNames = new Set<string>();
  const indexStatements: string[] = [];

  for (const t of tables) {
    const cols = colsByTable.get(t)!;
    const pk = pkByTable.get(t);
    const tableFks = fksByTable.get(t) ?? [];
    const tableChecks = checks.filter((c) => c.table_name === t);

    lines.push(`CREATE TABLE ${t} (`);
    const colLines: string[] = [];

    for (const c of cols) {
      const ty = sqliteType(c);
      let line = `  ${c.column_name} ${ty}`;
      const isIdentity = truthy(c.is_identity);
      const isSingleColPk = pk?.cols.length === 1 && pk.cols[0] === c.column_name;

      if (isIdentity) {
        if (!isSingleColPk) {
          fail(`IDENTITY on non-single-PK column: ${t}.${c.column_name} — needs manual porting`);
        }
        line = `  ${c.column_name} INTEGER PRIMARY KEY AUTOINCREMENT`;
        colLines.push(line);
        continue;
      }
      if (isSingleColPk) line += " PRIMARY KEY";
      if (!truthy(c.is_nullable)) line += " NOT NULL";
      if (c.default_definition) {
        const d = translateDefault(t, c.column_name, c.default_definition);
        if (d !== null) line += ` DEFAULT ${d}`;
      }
      colLines.push(line);
    }

    // Multi-column PK
    if (pk && pk.cols.length > 1) {
      colLines.push(`  PRIMARY KEY (${pk.cols.join(", ")})`);
    }

    // CHECK constraints (named, so future constraint-swap migrations can
    // reference them even though SQLite swaps require table rebuilds)
    for (const ck of tableChecks) {
      const translated = translateCheck(t, ck.constraint_name, ck.definition);
      if (translated !== null) {
        colLines.push(`  CONSTRAINT ${ck.constraint_name} CHECK ${translated.startsWith("(") ? translated : `(${translated})`}`);
      }
    }

    // FKs
    for (const fk of tableFks) {
      let line = `  CONSTRAINT ${fk.name} FOREIGN KEY (${fk.cols.join(", ")}) REFERENCES ${fk.refTable} (${fk.refCols.join(", ")})`;
      if (fk.del === "CASCADE") line += " ON DELETE CASCADE";
      else if (fk.del === "SET_NULL") line += " ON DELETE SET NULL";
      else if (fk.del === "SET_DEFAULT") {
        fail(`FK ON DELETE SET DEFAULT unsupported translation: ${t}.${fk.name}`);
      }
      if (fk.upd === "CASCADE") line += " ON UPDATE CASCADE";
      colLines.push(line);
    }

    lines.push(colLines.join(",\n"));
    lines.push(");");
    lines.push("");

    // Secondary indexes (PK index is implicit; unique CONSTRAINTS become
    // unique INDEXES — same enforcement, keeps original names)
    const tIdx = indexCols.filter((r) => r.table_name === t && !truthy(r.is_primary_key));
    const byName = new Map<string, PkUqRow[]>();
    for (const r of tIdx) {
      const arr = byName.get(r.index_name) ?? [];
      arr.push(r);
      byName.set(r.index_name, arr);
    }
    for (const [idxName, rows] of [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const keyCols = rows
        .filter((r) => !truthy(r.is_included_column))
        .sort((a, b) => a.key_ordinal - b.key_ordinal);
      const included = rows.filter((r) => truthy(r.is_included_column));
      const isUnique = truthy(rows[0].is_unique) || truthy(rows[0].is_unique_constraint);
      // SQLite has no INCLUDE. For non-unique indexes, appending included
      // columns preserves the covering behavior. For unique indexes they are
      // dropped (adding them would WEAKEN uniqueness).
      const finalCols = [
        ...keyCols.map((r) => `${r.column_name}${truthy(r.is_descending_key) ? " DESC" : ""}`),
        ...(!isUnique ? included.map((r) => r.column_name).sort() : []),
      ];
      let name = idxName;
      if (usedIndexNames.has(name)) name = `${t}__${name}`;
      if (usedIndexNames.has(name)) {
        fail(`INDEX NAME COLLISION even after prefixing: ${name}`);
        continue;
      }
      usedIndexNames.add(name);
      let stmt = `CREATE ${isUnique ? "UNIQUE " : ""}INDEX ${name} ON ${t} (${finalCols.join(", ")})`;
      if (truthy(rows[0].has_filter) && rows[0].filter_definition) {
        const filter = translateCheck(t, `filter of ${idxName}`, rows[0].filter_definition);
        if (filter === null) continue;
        stmt += ` WHERE ${filter}`;
      }
      stmt += ";";
      if (isUnique && included.length > 0) {
        indexStatements.push(`-- NOTE: MSSQL INCLUDE(${included.map((r) => r.column_name).join(", ")}) dropped (unique index; INCLUDE never affects uniqueness)`);
      }
      indexStatements.push(stmt);
    }
  }

  lines.push("-- ─── Indexes ─────────────────────────────────────────────────────────");
  lines.push(...indexStatements);
  lines.push("");

  // ─── Emit column metadata module ──────────────────────────────────────────
  const tsLines: string[] = [];
  tsLines.push("// GENERATED by scripts/generate-sqlite-baseline.ts — do not edit.");
  tsLines.push("//");
  tsLines.push("// better-sqlite3 has no per-column type parsers, so the SQLite Kysely");
  tsLines.push("// layer converts values at the result boundary BY COLUMN NAME:");
  tsLines.push("//   * timestamp columns: ISO-8601 UTC string → Date (write side is the");
  tsLines.push("//     driver facade serializing Date → toISOString())");
  tsLines.push("//   * boolean (BIT) columns: 0/1 → false/true (matching tedious)");
  tsLines.push("// Name-collision safety is enforced at generation time: a name listed");
  tsLines.push("// here has that type in EVERY table it appears in.");
  tsLines.push("");
  tsLines.push("export const SQLITE_TIMESTAMP_COLUMNS: ReadonlySet<string> = new Set([");
  for (const name of [...timestampCols.keys()].sort()) tsLines.push(`  ${JSON.stringify(name)},`);
  tsLines.push("]);");
  tsLines.push("");
  tsLines.push("export const SQLITE_BOOLEAN_COLUMNS: ReadonlySet<string> = new Set([");
  for (const name of [...booleanCols.keys()].sort()) tsLines.push(`  ${JSON.stringify(name)},`);
  tsLines.push("]);");
  tsLines.push("");

  if (failures.length > 0) {
    console.error(`\nGENERATION FAILED — ${failures.length} untranslatable construct(s):\n`);
    for (const f of failures) console.error("  ✗ " + f);
    console.error("\nNothing was written. Fix the translation map or the schema.");
    process.exit(1);
  }

  mkdirSync(join(process.cwd(), "migrations", "sqlite"), { recursive: true });
  writeFileSync(OUT_SQL, lines.join("\n"));
  writeFileSync(OUT_META, tsLines.join("\n"));
  console.log(`Wrote ${OUT_SQL}`);
  console.log(`  tables: ${tables.length}, checks: ${checks.length}, fks: ${fks.length}, indexes: ${indexStatements.filter((s) => s.startsWith("CREATE")).length}`);
  console.log(`Wrote ${OUT_META}`);
  console.log(`  timestamp columns: ${timestampCols.size}, boolean columns: ${booleanCols.size}`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
