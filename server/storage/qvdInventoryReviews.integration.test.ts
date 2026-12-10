/**
 * Task #449 — QVD-inventory review lifecycle against a REAL sqlite database
 * (harness pattern = jobQvdIndex.integration.test.ts).
 *
 * Contract under test:
 *   - saveQvdInventoryReview re-reads the job inside its transaction,
 *     recomputes the script sha, and refuses stale confirmations
 *     (script_changed + currentScriptSha256) — never trusting the client's
 *     sha as evidence.
 *   - A saved confirmation merges the reviewer's added refs into
 *     job_qvd_index IN THE SAME TRANSACTION; revoking re-syncs back to
 *     scan-only rows.
 *   - A re-conversion (new script text) automatically drops the manual rows
 *     at index re-stamp time (stored sha goes stale) — no cleanup job.
 *   - listJobsWithUnconfirmedQvdInventory reports exactly the apps whose
 *     scripts carry indirection caveats without a fresh confirmation.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";
import { hashLoadScript } from "../services/qvdInventoryStatus";

let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-qvdinvrev-it-"));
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

async function barrelDb() {
  const { db } = await import("../db");
  return db;
}

async function getStorage() {
  const { storage } = await import("./index");
  return storage;
}

function makeReport(loadScript: string | null): unknown {
  return {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 1,
    },
    ...(loadScript === null
      ? {}
      : {
          qvdMetadata: {
            tableName: "T",
            creator: "c",
            creationTime: "2026-01-01",
            recordCount: 1,
            fieldCount: 1,
            loadScript,
          },
        }),
  };
}

async function seedJob(name: string, loadScript: string | null): Promise<string> {
  const storage = await getStorage();
  const job = await storage.createConversionJob({
    name,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: `${name}.qvf`,
    sourceFileSize: 10,
    sourceFileType: "qvf",
    sourceFilePath: `/it/${name}`,
    submittedBy: "it-suite",
  } as any);
  await storage.updateConversionJob(job.id, {
    status: "completed" as any,
    completedAt: new Date(),
    conversionReport: makeReport(loadScript) as any,
  });
  return job.id;
}

async function indexBasenames(jobId: string): Promise<string[]> {
  const db = await barrelDb();
  const rows = await db
    .selectFrom("job_qvd_index")
    .select(["basename_lower"])
    .where("job_id", "=", jobId)
    .where("relation", "=", "ref")
    .orderBy("ord")
    .execute();
  return rows.map((r) => r.basename_lower);
}

const VAR_SCRIPT =
  "SET vDir = lib://Extracts;\nLOAD A FROM [lib://Extracts/Scanned.qvd] (qvd);\nLOAD B FROM [$(vDir)/Other.qvd] (qvd);";
const VAR_SCRIPT_V2 = VAR_SCRIPT + "\n// re-converted";

describe("qvd_inventory_reviews lifecycle (real sqlite)", () => {
  it("save → manual refs land in the index; revoke → back to scan-only", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("InvApp", VAR_SCRIPT);
    const before = await indexBasenames(jobId);
    expect(before).toContain("scanned.qvd");
    expect(before).not.toContain("missed.qvd");

    const saved = await storage.saveQvdInventoryReview({
      jobId,
      expectedScriptSha256: hashLoadScript(VAR_SCRIPT),
      addedRefs: [{ basename: "Missed.qvd", dirPaths: ["lib://Extracts"] }],
      note: "verified against the prod QVD folder",
      confirmedBy: null,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.review.addedRefs).toEqual([
      { basename: "Missed.qvd", dirPaths: ["lib://Extracts"] },
    ]);

    const after = await indexBasenames(jobId);
    expect(after).toContain("missed.qvd");

    const row = await storage.getQvdInventoryReview(jobId);
    expect(row?.scriptSha256).toBe(hashLoadScript(VAR_SCRIPT));
    expect(row?.note).toBe("verified against the prod QVD folder");

    // Second save = upsert, not duplicate.
    const resaved = await storage.saveQvdInventoryReview({
      jobId,
      expectedScriptSha256: hashLoadScript(VAR_SCRIPT),
      addedRefs: [],
      note: null,
      confirmedBy: null,
    });
    expect(resaved.ok).toBe(true);
    expect(await indexBasenames(jobId)).not.toContain("missed.qvd");

    const deleted = await storage.deleteQvdInventoryReview(jobId);
    expect(deleted).toBe(true);
    expect(await storage.deleteQvdInventoryReview(jobId)).toBe(false);
    expect(await indexBasenames(jobId)).toEqual(before);
  });

  it("refuses stale/absent-script/unknown-job confirmations with typed reasons", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("InvApp2", VAR_SCRIPT);

    const stale = await storage.saveQvdInventoryReview({
      jobId,
      expectedScriptSha256: "0".repeat(64),
      addedRefs: [],
      note: null,
      confirmedBy: null,
    });
    expect(stale).toMatchObject({
      ok: false,
      reason: "script_changed",
      currentScriptSha256: hashLoadScript(VAR_SCRIPT),
    });

    const scriptless = await seedJob("NoScript", null);
    expect(
      await storage.saveQvdInventoryReview({
        jobId: scriptless,
        expectedScriptSha256: "0".repeat(64),
        addedRefs: [],
        note: null,
        confirmedBy: null,
      }),
    ).toMatchObject({ ok: false, reason: "no_script" });

    expect(
      await storage.saveQvdInventoryReview({
        jobId: "00000000-0000-0000-0000-000000000000",
        expectedScriptSha256: "0".repeat(64),
        addedRefs: [],
        note: null,
        confirmedBy: null,
      }),
    ).toMatchObject({ ok: false, reason: "job_not_found" });
  });

  it("a re-conversion drops manual rows at re-stamp and goes back to unconfirmed", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("InvApp3", VAR_SCRIPT);
    const saved = await storage.saveQvdInventoryReview({
      jobId,
      expectedScriptSha256: hashLoadScript(VAR_SCRIPT),
      addedRefs: [{ basename: "Missed.qvd", dirPaths: [] }],
      note: null,
      confirmedBy: null,
    });
    expect(saved.ok).toBe(true);
    expect(await indexBasenames(jobId)).toContain("missed.qvd");

    // Re-conversion writes a NEW script → same-transaction index re-stamp
    // sees the stored sha is stale and keeps scan rows only.
    await storage.updateConversionJob(jobId, {
      conversionReport: makeReport(VAR_SCRIPT_V2) as any,
    });
    expect(await indexBasenames(jobId)).not.toContain("missed.qvd");

    const unconfirmed = await storage.listJobsWithUnconfirmedQvdInventory();
    expect(unconfirmed.map((j) => j.id)).toContain(jobId);
  });

  it("listJobsWithUnconfirmedQvdInventory excludes confirmed and clean apps", async () => {
    const storage = await getStorage();
    const flagged = await seedJob("FlaggedApp", VAR_SCRIPT);
    const clean = await seedJob(
      "CleanApp",
      "LOAD A FROM [lib://Extracts/Plain.qvd] (qvd);",
    );

    let list = await storage.listJobsWithUnconfirmedQvdInventory();
    expect(list.map((j) => j.id)).toContain(flagged);
    expect(list.map((j) => j.id)).not.toContain(clean);

    const saved = await storage.saveQvdInventoryReview({
      jobId: flagged,
      expectedScriptSha256: hashLoadScript(VAR_SCRIPT),
      addedRefs: [],
      note: null,
      confirmedBy: null,
    });
    expect(saved.ok).toBe(true);
    list = await storage.listJobsWithUnconfirmedQvdInventory();
    expect(list.map((j) => j.id)).not.toContain(flagged);

    const facts = await storage.listQvdInventoryReviewFacts([flagged, clean]);
    expect(facts).toEqual([
      { jobId: flagged, scriptSha256: hashLoadScript(VAR_SCRIPT) },
    ]);
  });
});
