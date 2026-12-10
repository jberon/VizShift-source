import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Task #468 — sqlite migration 0008 (rest kind CHECK swap) against a REAL
 * better-sqlite3 database, mirroring the boot runner's semantics: PRAGMA
 * foreign_keys=ON on the connection, each file applied in ONE transaction.
 *
 * The trap under test: sqlite can't ALTER a CHECK, so 0008 rebuilds
 * qvd_source_registry (and qvd_registry_suggestions) via DROP + recreate.
 * With foreign_keys=ON, dropping the registry table implicitly deletes
 * every probe-history and rebind-suggestion row through ON DELETE CASCADE
 * — the migration must snapshot children first and restore them after, or
 * an upgrade silently wipes probe evidence. (RENAMing the old table away
 * instead would rewrite the children's FK text to track the rename, which
 * is exactly as wrong.)
 */

const MIG_DIR = join(process.cwd(), "migrations", "sqlite");
const FILES_BEFORE = [
  "0001_initial.sql",
  "0002_job_qvd_index.sql",
  "0003_job_qvd_index_fidelity.sql",
  "0004_qvd_collision_signals.sql",
  "0005_probe_verification.sql",
  "0006_qvd_composite_identity.sql",
  "0007_qvd_inventory_reviews.sql",
];

function applyFile(db: Database.Database, name: string) {
  db.exec("BEGIN");
  db.exec(readFileSync(join(MIG_DIR, name), "utf8"));
  db.exec("COMMIT");
}

describe("sqlite migration 0008 — rest kind CHECK swap (Task #468)", () => {
  let db: Database.Database;

  beforeAll(() => {
    db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    for (const f of FILES_BEFORE) applyFile(db, f);
    // Seed BEFORE 0008 — the migration must preserve every row.
    db.prepare(
      "INSERT INTO qvd_source_registry (id, filename_pattern, upstream_kind, upstream_config) VALUES ('reg1','Sales.qvd','sql_server','{\"server\":\"edw\",\"database\":\"DW\",\"table\":\"t\"}')",
    ).run();
    db.prepare(
      "INSERT INTO qvd_registry_probe_history (id, registry_id, status, message) VALUES ('ph1','reg1','ok','fine')",
    ).run();
    db.prepare(
      "INSERT INTO qvd_registry_rebind_suggestions (id, registry_id, candidate_table, score, signature) VALUES ('rb1','reg1','t2',80,'sig1')",
    ).run();
    db.prepare(
      "INSERT INTO qvd_registry_suggestions (id, filename_pattern, upstream_kind, upstream_config, signature) VALUES ('sg1','X.qvd','csv','{\"filePath\":\"/x.csv\"}','sig2')",
    ).run();
    applyFile(db, "0008_qvd_rest_kind.sql");
  });

  afterAll(() => {
    db.close();
  });

  it("preserves registry rows AND cascade-vulnerable children through the rebuild", () => {
    const reg = db
      .prepare("SELECT filename_pattern, upstream_kind FROM qvd_source_registry WHERE id='reg1'")
      .get() as { filename_pattern: string; upstream_kind: string } | undefined;
    expect(reg).toEqual({ filename_pattern: "Sales.qvd", upstream_kind: "sql_server" });
    const ph = db
      .prepare("SELECT registry_id, status FROM qvd_registry_probe_history WHERE id='ph1'")
      .get() as { registry_id: string; status: string } | undefined;
    expect(ph).toEqual({ registry_id: "reg1", status: "ok" });
    const rb = db
      .prepare("SELECT registry_id, candidate_table FROM qvd_registry_rebind_suggestions WHERE id='rb1'")
      .get() as { registry_id: string; candidate_table: string } | undefined;
    expect(rb).toEqual({ registry_id: "reg1", candidate_table: "t2" });
    const sg = db
      .prepare("SELECT upstream_kind FROM qvd_registry_suggestions WHERE id='sg1'")
      .get() as { upstream_kind: string } | undefined;
    expect(sg).toEqual({ upstream_kind: "csv" });
  });

  it("new CHECK admits 'rest' on both tables", () => {
    expect(() =>
      db
        .prepare(
          "INSERT INTO qvd_source_registry (id, filename_pattern, upstream_kind, upstream_config) VALUES ('reg-rest','Api.qvd','rest','{\"url\":\"https://api.example.org/v1\"}')",
        )
        .run(),
    ).not.toThrow();
    expect(() =>
      db
        .prepare(
          "INSERT INTO qvd_registry_suggestions (id, filename_pattern, upstream_kind, upstream_config, signature) VALUES ('sg-rest','Api.qvd','rest','{\"url\":\"https://api.example.org/v1\"}','sig3')",
        )
        .run(),
    ).not.toThrow();
  });

  it("still rejects unknown kinds on both tables", () => {
    expect(() =>
      db
        .prepare(
          "INSERT INTO qvd_source_registry (id, filename_pattern, upstream_kind, upstream_config) VALUES ('reg-bad','B.qvd','bogus','{}')",
        )
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      db
        .prepare(
          "INSERT INTO qvd_registry_suggestions (id, filename_pattern, upstream_kind, upstream_config, signature) VALUES ('sg-bad','B.qvd','bogus','{}','sig4')",
        )
        .run(),
    ).toThrow(/CHECK/);
  });

  it("children still FK the rebuilt table — cascade fires on delete", () => {
    db.prepare("DELETE FROM qvd_source_registry WHERE id='reg1'").run();
    const ph = db
      .prepare("SELECT count(*) AS n FROM qvd_registry_probe_history WHERE registry_id='reg1'")
      .get() as { n: number };
    const rb = db
      .prepare(
        "SELECT count(*) AS n FROM qvd_registry_rebind_suggestions WHERE registry_id='reg1'",
      )
      .get() as { n: number };
    expect(ph.n).toBe(0);
    expect(rb.n).toBe(0);
    // FK integrity as a whole stays clean after the rebuild.
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("no snapshot tables left behind; identity + suggestion indexes restored", () => {
    const leftovers = db
      .prepare("SELECT name FROM sqlite_master WHERE name LIKE '_mig0008%'")
      .all();
    expect(leftovers).toEqual([]);
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(indexes).toContain("ux_qsr_identity");
    expect(indexes).toContain("ix_qrs_status_created");
    expect(indexes).toContain("ux_qrs_signature");
  });
});
