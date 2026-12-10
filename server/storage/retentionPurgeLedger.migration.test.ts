import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

describe("retention purge ledger migration contracts", () => {
  const mssql = readFileSync("migrations/mssql/0062_retention_purge_ledger.sql", "utf8");
  const sqlite0015 = readFileSync("migrations/sqlite/0015_retention_purge_ledger.sql", "utf8");
  const sqlite0016 = readFileSync("migrations/sqlite/0016_retention_purge_ledger_hardening.sql", "utf8");
  const sqlite0017 = readFileSync("migrations/sqlite/0017_retention_purge_conversion_guard.sql", "utf8");
  const sqlite = `${sqlite0015}\n${sqlite0016}\n${sqlite0017}`;
  const mssqlDown = readFileSync("migrations/mssql/0062_retention_purge_ledger.down.sql", "utf8");
  const jobsSource = readFileSync("server/storage/jobs.ts", "utf8");
  const pbixSource = readFileSync("server/storage/pbixPostprocess.ts", "utf8");
  const fidelitySource = readFileSync("server/storage/visualFidelity.ts", "utf8");
  const sidecarLockSource = readFileSync("server/storage/sidecarParentLock.ts", "utf8");
  const protectedProductionSources = [
    "server/storage/jobs.ts",
    "server/storage/jobsRequeue.ts",
    "server/storage/core.ts",
    "server/services/conversionApproval.ts",
    "server/storage/pbixPostprocess.ts",
    "server/storage/visualFidelity.ts",
  ].map((path) => readFileSync(path, "utf8"));

  it("keeps full object keys while indexing a fixed-width digest on MSSQL", () => {
    expect(mssql).toMatch(/\[object_key\]\s+NVARCHAR\(2048\)\s+NOT NULL/i);
    expect(mssql).toMatch(/HASHBYTES\('SHA2_256',\s*\[object_key\]\).*PERSISTED/i);
    expect(mssql).toMatch(/UNIQUE\s*\(\[purge_job_id\],\s*\[object_key_hash\]\)/i);
    expect(mssql).not.toMatch(/UNIQUE\s*\(\[purge_job_id\],\s*\[object_key\]\)/i);
    expect(sqlite).toMatch(/UNIQUE\s*\(purge_job_id,\s*object_key\)/i);
  });

  it("preserves the deployed SQLite migration and ledger deletion evidence", () => {
    expect(createHash("sha256").update(sqlite0015).digest("hex"))
      .toBe("14431bde79376b02470b90340c04564de7b44b4b2b7b58416caf5eeb0ea3b377");
    expect(createHash("sha256").update(sqlite0016).digest("hex"))
      .toBe("b46f4787debc9eabf9202f05bd5a3c788392d3fec32a0bb44c11fca0c797c6d3");
    expect(mssql).not.toMatch(/retention_purge_jobs_conversion_fk/i);
    const parentDefinition = sqlite0015.match(/CREATE TABLE retention_purge_jobs \(([\s\S]*?)\n\);/i)?.[1] ?? "";
    expect(parentDefinition).toMatch(/REFERENCES\s+conversion_jobs/i);
    expect(sqlite0016).toContain("retention_preserve_ledger_on_conversion_delete");
    expect(mssql).toContain("[job_name] NVARCHAR(512) NOT NULL");
    expect(sqlite0016).toContain("ADD COLUMN job_name TEXT");
    expect(sqlite0016).toMatch(/UPDATE retention_purge_jobs[\s\S]*conversion_jobs/i);
  });

  it("guards RCSI claims and post-marker sidecar references", () => {
    expect(jobsSource).toContain("UPDLOCK, READPAST, ROWLOCK, READCOMMITTEDLOCK");
    expect((mssql.match(/CREATE\s+TRIGGER/gi) ?? [])).toHaveLength(5);
    expect((mssqlDown.match(/DROP\s+TRIGGER/gi) ?? [])).toHaveLength(5);
    for (const name of [
      "trg_retention_guard_pbix_paths",
      "trg_retention_guard_fidelity_job_paths",
      "trg_retention_guard_visual_baseline_paths",
      "trg_retention_guard_fidelity_page_paths",
      "trg_retention_guard_conversion",
    ]) expect(mssql).toContain(name);
    for (const suffix of [
      "pbix_paths", "fidelity_job_paths", "visual_baseline_paths", "fidelity_page_paths",
    ]) {
      expect(sqlite).toContain(`retention_guard_${suffix}_insert`);
      expect(sqlite).toContain(`retention_guard_${suffix}_update`);
    }
    expect(mssql).not.toContain("retention_output_file_path_lock");
    expect(mssql).not.toContain("retention_completion_token");
    expect(mssql).toContain("LEFT JOIN conversion_jobs ci ON ci.id=i.job_id");
    expect(mssql).toContain("LEFT JOIN conversion_jobs cd ON cd.id=d.job_id");
    expect(mssql).toMatch(/SELECT i\.job_id[\s\S]*EXCEPT SELECT d\.job_id/i);
    expect(sqlite0017).toContain("retention_guard_purged_conversion_update");
    expect(sqlite).toContain("retention_guard_conversion_marker_update");
    expect(mssql).toMatch(/o\.state\s*<>\s*'succeeded'/);
    for (const locator of [
      "d.output_file_path",
      "pp.output_file_path",
      "pp.validated_pbix_path",
      "vf.output_file_path",
      "vb.image_object_key",
      "vp.render_object_key",
      "vp.baseline_object_key",
      "vp.heatmap_object_key",
    ]) expect(mssql).toContain(locator);
    expect(sqlite).toContain("o.state <> 'succeeded'");
    expect(mssqlDown.indexOf("DROP TRIGGER [trg_retention_guard_conversion]"))
      .toBeLessThan(mssqlDown.indexOf("DROP TABLE [retention_purge_jobs]"));
  });

  it("backfills every recoverable legacy locator with exact de-duplication", () => {
    for (const [column, kind] of [
      ["c.source_file_path", "source"],
      ["pp.output_file_path", "pbix_output"],
      ["vf.output_file_path", "visual_fidelity_output"],
      ["vb.image_object_key", "visual_baseline"],
    ]) {
      expect(mssql).toContain(column);
      expect(mssql).toContain(`'${kind}'`);
    }
    expect(mssql).toMatch(/PARTITION BY conversion_job_id,\s*object_key/i);
    expect(mssql).toMatch(/o\.object_key\s*=\s*r\.object_key/i);
  });

  it("never uses raw bare OUTPUT in protected-table production modules", () => {
    for (const source of protectedProductionSources) {
      for (const line of source.split("\n")) {
        if (/\bOUTPUT\s+inserted\b/i.test(line)) expect(line).toMatch(/\bINTO\b/i);
      }
    }
  });

  it("enforces parent-before-child ordering for every sidecar mutation", () => {
    expect(sidecarLockSource).toContain("UPDLOCK, HOLDLOCK, ROWLOCK");
    expect(sidecarLockSource).toContain("lockSidecarParent requires an existing transaction");
    const methods = [
      [pbixSource, "enqueuePbixPostprocessJob"],
      [pbixSource, "claimNextPendingPbixPostprocessJob"],
      [pbixSource, "recordPbixPostprocessResult"],
      [pbixSource, "recordPbixPostprocessValidatedPath"],
      [fidelitySource, "upsertVisualBaseline"],
      [fidelitySource, "deleteVisualBaseline"],
      [fidelitySource, "enqueueVisualFidelityJob"],
      [fidelitySource, "claimNextPendingVisualFidelityJob"],
      [fidelitySource, "recordVisualFidelityPage"],
      [fidelitySource, "recordVisualFidelityResult"],
    ] as const;
    for (const [source, name] of methods) {
      const start = source.indexOf(`async ${name}`);
      const end = source.indexOf("\n    },", start);
      const body = source.slice(start, end);
      const lock = body.indexOf("lockSidecarParent(");
      expect(lock, `${name} must acquire the shared parent lock`).toBeGreaterThan(-1);
      const childWritePositions = [
        body.indexOf('.insertInto("pbix_postprocess_jobs")'),
        body.indexOf('.updateTable("pbix_postprocess_jobs")'),
        body.indexOf('.insertInto("visual_fidelity_jobs")'),
        body.indexOf('.updateTable("visual_fidelity_jobs")'),
        body.indexOf('.insertInto("visual_baselines")'),
        body.indexOf('.deleteFrom("visual_baselines")'),
        body.indexOf('.insertInto("visual_fidelity_pages")'),
        body.indexOf('.deleteFrom("visual_fidelity_pages")'),
      ].filter((position) => position >= 0);
      expect(childWritePositions.length, `${name} must contain child DML`).toBeGreaterThan(0);
      expect(lock, `${name} must lock parent before child DML`)
        .toBeLessThan(Math.min(...childWritePositions));
    }
    for (const source of [pbixSource, fidelitySource]) {
      expect(source).toContain('.where("c.blobs_purged_at", "is", null)');
    }
    expect(jobsSource).toContain("hasActiveRetentionSidecarWork");
    expect(jobsSource).toContain("Sidecar processing is still active");
  });
});