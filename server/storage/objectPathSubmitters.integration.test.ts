/**
 * Task #416 — object-download entitlement evidence against a REAL sqlite DB.
 *
 * `listObjectPathSubmitters` is the sole ownership source for
 * `GET /objects/*` (non-admins may fetch only objects referenced by a job
 * they submitted). Two properties are security-critical:
 *
 * 1. Only SERVER-derived path columns count as ownership evidence. The
 *    original bypass vector — `scheduled_conversions.source_file_path`,
 *    which arrived verbatim in an authenticated-only JSON body so a
 *    malicious user could "schedule" a conversion naming a victim's object
 *    path (the architect-flagged bypass) — was REMOVED OUTRIGHT in Task
 *    #550 (migrations mssql/0059 + sqlite/0012). The rule now holds by
 *    construction; a test below pins the table's absence so the surface
 *    cannot quietly return.
 *
 * 2. Exact-match semantics: unknown paths report matched=false, and
 *    ownerless rows (NULL submitted_by) match without entitling anyone —
 *    the route denies non-admins in both cases.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "kysely";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";

let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-objpath-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function getStorage() {
  const { storage } = await import("./index");
  return storage;
}

async function seedJob(opts: {
  name: string;
  sourceFilePath: string;
  outputFilePath?: string | null;
  submittedBy?: string | null;
  department?: string | null;
  dataClass?: "deidentified" | "limited_dataset" | "phi";
}) {
  const storage = await getStorage();
  return storage.createConversionJob({
    name: opts.name,
    status: "completed",
    sourceFileName: `${opts.name}.qvf`,
    sourceFileSize: 100,
    sourceFileType: "qvf",
    sourceFilePath: opts.sourceFilePath,
    outputFilePath: opts.outputFilePath ?? null,
    submittedBy: opts.submittedBy ?? null,
    department: opts.department ?? null,
    dataClass: opts.dataClass ?? "deidentified",
  });
}

describe("listObjectPathSubmitters (real sqlite)", () => {
  it("credits the job submitter for server-derived source and output paths", async () => {
    const storage = await getStorage();
    await seedJob({
      name: "alice-upload",
      sourceFilePath: "/objects/uploads/src-alice",
      outputFilePath: "/objects/outputs/out-alice",
      submittedBy: "alice",
    });

    expect(await storage.listObjectPathSubmitters("/objects/uploads/src-alice")).toEqual({
      matched: true,
      submitters: ["alice"],
    });
    expect(await storage.listObjectPathSubmitters("/objects/outputs/out-alice")).toEqual({
      matched: true,
      submitters: ["alice"],
    });
  });

  it("SECURITY (Task #550): the poisoned client-path surface is gone by construction — scheduled_conversions no longer exists", async () => {
    // The forged-schedule bypass (a client-supplied source_file_path minting
    // ownership) was closed by REMOVING the surface, not by filtering it out
    // of the entitlement query. Pin the table's absence in the live schema:
    // if a future migration resurrects it, this fails and forces the
    // "server-derived paths only" evidence rules to be re-reviewed.
    const { db } = await import("../db");
    const rows = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scheduled_conversions'`.execute(db);
    expect(rows.rows).toEqual([]);
  });

  it("credits artifact paths through the job join (post-process output)", async () => {
    const job = await seedJob({
      name: "bob-artifact",
      sourceFilePath: "/objects/uploads/src-bob",
      submittedBy: "bob",
    });
    const { db } = await import("../db");
    await db
      .insertInto("pbix_postprocess_jobs")
      .values({
        job_id: job.id,
        output_file_path: "/objects/postprocess/bob-validated",
        output_file_name: "bob.pbix",
      } as never)
      .execute();

    const storage = await getStorage();
    expect(
      await storage.listObjectPathSubmitters("/objects/postprocess/bob-validated"),
    ).toEqual({ matched: true, submitters: ["bob"] });
  });

  it("unknown paths report matched=false", async () => {
    const storage = await getStorage();
    expect(await storage.listObjectPathSubmitters("/objects/uploads/never-seen")).toEqual({
      matched: false,
      submitters: [],
    });
  });

  it("ownerless rows match without entitling anyone", async () => {
    const storage = await getStorage();
    await seedJob({
      name: "ownerless",
      sourceFilePath: "/objects/uploads/ownerless-blob",
      submittedBy: null,
    });
    expect(
      await storage.listObjectPathSubmitters("/objects/uploads/ownerless-blob"),
    ).toEqual({ matched: true, submitters: [] });
  });
});

describe("getExportHistory access filtering (real sqlite)", () => {
  it("returns only rows owned by the caller and inside their ABAC scope", async () => {
    const storage = await getStorage();
    const aliceCardiology = await seedJob({
      name: "alice-cardiology",
      sourceFilePath: "/objects/uploads/alice-cardiology",
      submittedBy: "alice",
      department: "cardiology",
      dataClass: "limited_dataset",
    });
    const aliceOncology = await seedJob({
      name: "alice-oncology",
      sourceFilePath: "/objects/uploads/alice-oncology",
      submittedBy: "alice",
      department: "oncology",
      dataClass: "limited_dataset",
    });
    const bobCardiology = await seedJob({
      name: "bob-cardiology",
      sourceFilePath: "/objects/uploads/bob-cardiology",
      submittedBy: "bob",
      department: "cardiology",
      dataClass: "limited_dataset",
    });

    await storage.createExportHistory({
      jobId: aliceCardiology.id,
      exportType: "pbix",
      fileName: "alice-cardio.pbix",
      filePath: "https://untrusted.example/alice-cardio",
      exportedBy: "forged-browser-value",
    });
    await storage.createExportHistory({
      jobId: aliceOncology.id,
      exportType: "pbix",
      fileName: "alice-oncology.pbix",
      filePath: "/tmp/alice-oncology.pbix",
      exportedBy: "alice",
    });
    await storage.createExportHistory({
      jobId: bobCardiology.id,
      exportType: "pbix",
      fileName: "bob-cardio.pbix",
      filePath: "/tmp/bob-cardio.pbix",
      exportedBy: "alice",
    });
    await storage.createExportHistory({
      jobId: null,
      exportType: "pdf",
      fileName: "legacy-ownerless.pdf",
      filePath: "https://untrusted.example/legacy",
      exportedBy: "alice",
    });

    const visible = await storage.getExportHistory({
      submittedBy: "alice",
      scope: {
        role: "viewer",
        departmentAllowlist: ["cardiology"],
        dataClassAllowlist: ["limited_dataset"],
      },
    });
    expect(visible.map((row) => row.fileName)).toEqual(["alice-cardio.pbix"]);
    expect(await storage.getExportHistory({ submittedBy: null })).toEqual([]);

    const adminVisible = await storage.getExportHistory();
    expect(adminVisible.map((row) => row.fileName).sort()).toEqual([
      "alice-cardio.pbix",
      "alice-oncology.pbix",
      "bob-cardio.pbix",
      "legacy-ownerless.pdf",
    ]);
  });
});

describe("analysis metadata collection scope filtering (real sqlite)", () => {
  it("returns only metadata joined to an in-scope job and hides unbound legacy rows", async () => {
    const storage = await getStorage();
    const inScopeJob = await seedJob({
      name: "metadata-in-scope",
      sourceFilePath: "/objects/uploads/metadata-in-scope",
      submittedBy: "alice",
      department: "cardiology",
      dataClass: "limited_dataset",
    });
    const otherDepartmentJob = await seedJob({
      name: "metadata-other-department",
      sourceFilePath: "/objects/uploads/metadata-other-department",
      submittedBy: "alice",
      department: "oncology",
      dataClass: "limited_dataset",
    });
    const otherDataClassJob = await seedJob({
      name: "metadata-other-data-class",
      sourceFilePath: "/objects/uploads/metadata-other-data-class",
      submittedBy: "alice",
      department: "cardiology",
      dataClass: "phi",
    });
    const { db } = await import("../db");
    const prefix = randomUUID();
    const ids = (suffix: string) => ({
      inScope: `${prefix}-${suffix}-in`,
      otherDepartment: `${prefix}-${suffix}-dept`,
      otherDataClass: `${prefix}-${suffix}-class`,
      unbound: `${prefix}-${suffix}-unbound`,
    });
    const ruleIds = ids("rule");
    const resultIds = ids("result");
    const sectionIds = ids("section");
    const rlsIds = ids("rls");
    const scriptIds = ids("script");
    const regressionIds = ids("regression");
    const scheduleIds = ids("schedule");
    const jobIds = [
      inScopeJob.id,
      otherDepartmentJob.id,
      otherDataClassJob.id,
      null,
    ];

    await db.insertInto("validation_rules").values(
      [
        { id: ruleIds.inScope, job_id: jobIds[0], name: "in", validation_type: "row_count" },
        { id: ruleIds.otherDepartment, job_id: jobIds[1], name: "dept", validation_type: "row_count" },
        { id: ruleIds.otherDataClass, job_id: jobIds[2], name: "class", validation_type: "row_count" },
        { id: ruleIds.unbound, job_id: null, name: "unbound", validation_type: "row_count" },
      ] as never,
    ).execute();
    await db.insertInto("validation_results").values(
      [
        { id: resultIds.inScope, rule_id: ruleIds.inScope, job_id: jobIds[0], status: "passed" },
        { id: resultIds.otherDepartment, rule_id: ruleIds.otherDepartment, job_id: jobIds[1], status: "passed" },
        { id: resultIds.otherDataClass, rule_id: ruleIds.otherDataClass, job_id: jobIds[2], status: "passed" },
        { id: resultIds.unbound, rule_id: ruleIds.unbound, job_id: null, status: "passed" },
      ] as never,
    ).execute();
    await db.insertInto("section_access_rules").values(
      [
        { id: sectionIds.inScope, job_id: jobIds[0], access_type: "user", access_field: "USERID" },
        { id: sectionIds.otherDepartment, job_id: jobIds[1], access_type: "user", access_field: "USERID" },
        { id: sectionIds.otherDataClass, job_id: jobIds[2], access_type: "user", access_field: "USERID" },
        { id: sectionIds.unbound, job_id: null, access_type: "user", access_field: "USERID" },
      ] as never,
    ).execute();
    await db.insertInto("rls_mappings").values(
      [
        { id: rlsIds.inScope, job_id: jobIds[0], role_name: "in", table_name: "t", dax_filter: "TRUE()" },
        { id: rlsIds.otherDepartment, job_id: jobIds[1], role_name: "dept", table_name: "t", dax_filter: "TRUE()" },
        { id: rlsIds.otherDataClass, job_id: jobIds[2], role_name: "class", table_name: "t", dax_filter: "TRUE()" },
        { id: rlsIds.unbound, job_id: null, role_name: "unbound", table_name: "t", dax_filter: "TRUE()" },
      ] as never,
    ).execute();
    await db.insertInto("load_scripts").values(
      [
        { id: scriptIds.inScope, job_id: jobIds[0], name: "in", script_type: "qvs", original_content: "LOAD 1;" },
        { id: scriptIds.otherDepartment, job_id: jobIds[1], name: "dept", script_type: "qvs", original_content: "LOAD 1;" },
        { id: scriptIds.otherDataClass, job_id: jobIds[2], name: "class", script_type: "qvs", original_content: "LOAD 1;" },
        { id: scriptIds.unbound, job_id: null, name: "unbound", script_type: "qvs", original_content: "LOAD 1;" },
      ] as never,
    ).execute();
    await db.insertInto("regression_tests").values(
      [
        { id: regressionIds.inScope, job_id: jobIds[0], name: "in", test_type: "row_count" },
        { id: regressionIds.otherDepartment, job_id: jobIds[1], name: "dept", test_type: "row_count" },
        { id: regressionIds.otherDataClass, job_id: jobIds[2], name: "class", test_type: "row_count" },
        { id: regressionIds.unbound, job_id: null, name: "unbound", test_type: "row_count" },
      ] as never,
    ).execute();
    await db.insertInto("test_schedules").values(
      [
        { id: scheduleIds.inScope, job_id: jobIds[0], name: "in", frequency: "daily" },
        { id: scheduleIds.otherDepartment, job_id: jobIds[1], name: "dept", frequency: "daily" },
        { id: scheduleIds.otherDataClass, job_id: jobIds[2], name: "class", frequency: "daily" },
        { id: scheduleIds.unbound, job_id: null, name: "unbound", frequency: "daily" },
      ] as never,
    ).execute();

    const scoped = {
      role: "viewer" as const,
      departmentAllowlist: ["cardiology"],
      dataClassAllowlist: ["limited_dataset" as const],
    };
    const readers = [
      () => storage.getValidationRules(scoped),
      () => storage.getAllValidationResults(scoped),
      () => storage.getSectionAccessRules(scoped),
      () => storage.getRlsMappings(scoped),
      () => storage.getLoadScripts(scoped),
      () => storage.getRegressionTests(scoped),
      () => storage.getTestSchedules(scoped),
    ];
    const expectedIds = [
      ruleIds.inScope,
      resultIds.inScope,
      sectionIds.inScope,
      rlsIds.inScope,
      scriptIds.inScope,
      regressionIds.inScope,
      scheduleIds.inScope,
    ];

    for (let i = 0; i < readers.length; i += 1) {
      expect((await readers[i]()).map((row) => row.id)).toEqual([expectedIds[i]]);
    }

    const denyAll = {
      role: "viewer" as const,
      departmentAllowlist: [] as string[],
      dataClassAllowlist: null,
    };
    for (const reader of [
      () => storage.getValidationRules(denyAll),
      () => storage.getAllValidationResults(denyAll),
      () => storage.getSectionAccessRules(denyAll),
      () => storage.getRlsMappings(denyAll),
      () => storage.getLoadScripts(denyAll),
      () => storage.getRegressionTests(denyAll),
      () => storage.getTestSchedules(denyAll),
    ]) {
      expect(await reader()).toEqual([]);
    }

    expect(await storage.getValidationRules({
      role: "admin",
      departmentAllowlist: null,
      dataClassAllowlist: null,
    })).toHaveLength(4);
  });
});
