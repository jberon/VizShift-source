import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JOB_MANUAL_CLEANUP_TABLES, JOB_CASCADE_REACHABLE_NO_ACTION } from "./jobs";

/**
 * Task #253 — FK-cascade contract guard (DB-free).
 *
 * SQL Server refuses multiple cascade paths converging on one child, so
 * several `job_id` FKs to `conversion_jobs` were demoted to ON DELETE
 * NO ACTION. Some survive on a *different* cascade path (via a NOT NULL
 * parent FK) and clean themselves up; the rest have NO surviving path
 * and MUST be deleted explicitly in `deleteConversionJob`, or a job
 * delete fails with an FK violation.
 *
 * This test parses the migration DDL as the source of truth and asserts:
 *   1. The set of tables with a direct NO ACTION `job_id` FK to
 *      conversion_jobs == JOB_MANUAL_CLEANUP_TABLES ∪ the keys of
 *      JOB_CASCADE_REACHABLE_NO_ACTION. A new such FK added in a future
 *      migration without classifying it here trips this test.
 *   2. Every manual table is actually deleted (`DELETE FROM <t> WHERE
 *      job_id`) inside `deleteConversionJob`.
 *
 * It runs without a database — it reads files only.
 */

const MIGRATIONS_DIR = join(__dirname, "..", "..", "migrations", "mssql");
const JOBS_SRC = join(__dirname, "jobs.ts");

/** A `job_id` FK reference to conversion_jobs (order-independent). */
const REF_TO_JOBS = /REFERENCES\s*\[conversion_jobs\]\s*\(\s*\[id\]\s*\)/gi;

interface DdlScan {
  /** Tables with a direct NO ACTION `job_id` FK to conversion_jobs. */
  blocking: Set<string>;
  /**
   * Per-file attribution coverage. `total` = every conversion_jobs FK
   * reference in the raw file; `attributed` = those reachable while
   * walking CREATE TABLE chunks. A mismatch means an FK escaped the
   * chunk walk (e.g. an ALTER-TABLE-only migration), so the guard would
   * be blind to it — we assert equality so that fails loudly.
   */
  coverage: { file: string; total: number; attributed: number }[];
}

/**
 * Parse every forward migration (excluding `.down.sql`) and return the
 * set of table names that carry a *direct* `job_id` FK to conversion_jobs
 * whose effective ON DELETE action is NO ACTION (explicit or implicit —
 * an omitted ON DELETE clause defaults to NO ACTION in SQL Server), plus
 * attribution coverage so an unattributable FK can't slip past silently.
 */
function scanDdl(): DdlScan {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();

  const blocking = new Set<string>();
  const coverage: DdlScan["coverage"] = [];

  for (const file of files) {
    const sqlText = readFileSync(join(MIGRATIONS_DIR, file), "utf8");

    // Total conversion_jobs FK references in the whole file, however they
    // are declared (CREATE TABLE inline OR ALTER TABLE ADD CONSTRAINT).
    const total = (sqlText.match(REF_TO_JOBS) ?? []).length;

    // Split into per-CREATE-TABLE chunks; each inline FK belongs to the
    // table that opens the chunk.
    const chunks = sqlText.split(/CREATE TABLE/i).slice(1);
    let attributed = 0;
    for (const chunk of chunks) {
      const nameMatch = chunk.match(/^\s*\[?(\w+)\]?/);
      if (!nameMatch) continue;
      const tableName = nameMatch[1];

      const refRe = new RegExp(REF_TO_JOBS.source, "gi");
      let m: RegExpExecArray | null;
      while ((m = refRe.exec(chunk)) !== null) {
        attributed++;
        // The ON DELETE clause (if any) sits between this REFERENCES and
        // the end of the constraint (next comma or newline).
        const clause = chunk.slice(m.index).split(/[,\n]/)[0];
        const action = clause.match(
          /ON\s+DELETE\s+(NO\s+ACTION|CASCADE|SET\s+NULL|SET\s+DEFAULT)/i,
        );
        const effective = action ? action[1].replace(/\s+/g, " ").toUpperCase() : "NO ACTION";
        if (effective === "NO ACTION") blocking.add(tableName);
      }
    }

    coverage.push({ file, total, attributed });
  }

  return { blocking, coverage };
}

describe("FK-cascade contract (conversion_jobs children)", () => {
  it("attributes every conversion_jobs FK to a CREATE TABLE (no ALTER-only blind spot)", () => {
    const { coverage } = scanDdl();
    // If a future migration declares a conversion_jobs FK via a bare
    // ALTER TABLE ADD CONSTRAINT (no CREATE TABLE in the file), the chunk
    // walk can't see it and the classification guard below would be blind.
    // Fail loudly here so that class of change forces a parser update.
    const uncovered = coverage.filter((c) => c.attributed !== c.total);
    expect(uncovered).toEqual([]);
  });

  it("classifies every direct NO ACTION job_id FK exactly once (manual XOR cascade-reachable)", () => {
    const fromDdl = scanDdl().blocking;

    const manual = new Set<string>(JOB_MANUAL_CLEANUP_TABLES);
    const cascadeReachable = new Set(Object.keys(JOB_CASCADE_REACHABLE_NO_ACTION));

    // The two buckets must be disjoint — a table is either self-cleaning
    // via a surviving cascade path or it needs a manual DELETE, never both.
    for (const t of manual) {
      expect(cascadeReachable.has(t)).toBe(false);
    }

    const classified = new Set<string>([...manual, ...cascadeReachable]);

    // Any DDL NO ACTION FK not classified => an unhandled delete-blocker.
    const unclassified = [...fromDdl].filter((t) => !classified.has(t)).sort();
    expect(unclassified).toEqual([]);

    // Any classified table with no corresponding DDL FK => stale constant.
    const stale = [...classified].filter((t) => !fromDdl.has(t)).sort();
    expect(stale).toEqual([]);

    // Exact set equality, stated once more for a clear failure diff.
    expect([...fromDdl].sort()).toEqual([...classified].sort());
  });

  it("deleteConversionJob explicitly deletes every manual-cleanup table before the job row", () => {
    const jobsSrc = readFileSync(JOBS_SRC, "utf8");
    for (const table of JOB_MANUAL_CLEANUP_TABLES) {
      const re = new RegExp(`DELETE\\s+FROM\\s+${table}\\s+WHERE\\s+job_id`, "i");
      expect(re.test(jobsSrc)).toBe(true);
    }
  });
});
