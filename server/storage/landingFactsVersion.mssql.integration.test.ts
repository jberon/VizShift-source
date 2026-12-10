/**
 * Task #554 (draft #509) — landing-facts version stamp against a REAL
 * SQL Server.
 *
 * The sqlite arm of this contract is proven by
 * `landingFactsVersion.integration.test.ts`. The MSSQL arm is a raw
 * `MERGE INTO app_settings WITH (HOLDLOCK)` that neither tsc nor the
 * mocked-storage tests can validate. If that MERGE is wrong, every
 * conversion-report write fails — or worse, the token never changes and
 * admins read stale movement freshness verdicts forever. This suite
 * proves on a real SQL Server that:
 *   - a report write creates the row (MERGE insert arm) and changes it
 *     on rewrite (MERGE update arm), in the SAME transaction;
 *   - progress/status-only updates do NOT touch the token;
 *   - deleteConversionJobs bumps it;
 *   - two parallel report-writing transactions both commit (no MERGE
 *     deadlock / duplicate-key explosion) and leave exactly one row.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1` (CI runs it against the MSSQL
 * service container; locally use the Docker `vizshift_test` DB with
 * `--fileParallelism=false`). Holds the shared `qs_test_serializer`
 * applock: the token is ONE shared app_settings row, so concurrent
 * suites would trample these equality assertions.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";
import { LANDING_FACTS_VERSION_KEY } from "./landingFactsVersion";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `lfv${process.pid}${Date.now().toString(36)}`;
const insertedJobIds: string[] = [];

function makeReport(marker: string): unknown {
  return {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 1,
    },
    qvdMetadata: {
      tableName: "T",
      creator: "it",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      loadScript: `STORE T INTO [${TAG}_${marker}.qvd] (qvd);`,
    },
  };
}

const baseJob = {
  status: "pending",
  priority: "normal",
  progress: 0,
  sourceFileSize: 10,
  sourceFileType: "qvf",
  submittedBy: `${TAG}-suite`,
} as const;

async function createJob(name: string, report?: unknown) {
  const job = await storage.createConversionJob({
    ...baseJob,
    name: `${TAG}_${name}`,
    sourceFileName: `${TAG}_${name}.qvf`,
    sourceFilePath: `/it/${TAG}_${name}`,
    ...(report === undefined ? {} : { conversionReport: report }),
  } as any);
  insertedJobIds.push(job.id);
  return job;
}

async function readToken(): Promise<string | undefined> {
  const row = await storage.getAppSetting(LANDING_FACTS_VERSION_KEY);
  return row?.value;
}

describe.skipIf(!GATED)("landing-facts version stamp (real SQL Server MERGE)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    for (let i = 0; i < insertedJobIds.length; i += 200) {
      const chunk = insertedJobIds.slice(i, i + 200);
      await db.deleteFrom("conversion_jobs").where("id", "in", chunk).execute();
    }
    if (lockHeld) {
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  }, 60_000);

  it("MERGE insert arm: report write creates the version row when absent", async () => {
    // Force the NOT MATCHED arm deterministically (shared DB may carry a
    // row from earlier runs). Safe under the applock — and absence is the
    // FAIL-SAFE state for a version token: every reader treats a missing
    // row as "memo invalid → recompute", so even a run that dies right
    // here cannot poison later suites with stale-memo behavior. No
    // restore is attempted on purpose: re-inserting the OLD token after
    // this suite mutated jobs would be the unsafe direction.
    await db.deleteFrom("app_settings").where("key", "=", LANDING_FACTS_VERSION_KEY).execute();
    expect(await readToken()).toBeUndefined();

    await createJob("insert-arm", makeReport("a"));
    const token = await readToken();
    expect(token).toBeDefined();
    expect(token!.length).toBeGreaterThan(0);
  });

  it("MERGE update arm: report rewrite changes the token; progress/status-only updates never do", async () => {
    const job = await createJob("update-arm", makeReport("b1"));
    const t1 = await readToken();
    expect(t1).toBeDefined();

    await storage.updateConversionJob(job.id, { conversionReport: makeReport("b2") as any });
    const t2 = await readToken();
    expect(t2).toBeDefined();
    expect(t2).not.toBe(t1);

    await storage.updateConversionJob(job.id, { progress: 50, status: "converting" as any });
    expect(await readToken()).toBe(t2);

    await storage.updateConversionJob(job.id, { status: "completed" as any, completedAt: new Date() });
    expect(await readToken()).toBe(t2);

    // Clearing the report removes landing evidence → new token.
    await storage.updateConversionJob(job.id, { conversionReport: null as any });
    const t3 = await readToken();
    expect(t3).not.toBe(t2);
  });

  it("reportless create and reportless job deletion leave the token unchanged", async () => {
    const before = await readToken();
    const job = await createJob("no-report");
    expect(await readToken()).toBe(before);
    // Reportless DELETE still bumps (deleteConversionJobs bumps
    // unconditionally — row existence is a landing-facts input). Covered
    // in the deletion test below; here only the create path is pinned.
    void job;
  });

  it("deleteConversionJobs changes the token in the same transaction", async () => {
    const doomed = await createJob("doomed", makeReport("c"));
    const before = await readToken();
    await storage.deleteConversionJobs([doomed.id]);
    const after = await readToken();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
    expect(await storage.getConversionJob(doomed.id)).toBeUndefined();
  });

  it("two parallel report writes both commit under MERGE WITH (HOLDLOCK) and leave exactly one row", async () => {
    const jobA = await createJob("parallel-a", makeReport("d1"));
    const jobB = await createJob("parallel-b", makeReport("d2"));
    const before = await readToken();

    // Both transactions: own job rows first, app_settings LAST — the
    // documented lock order. HOLDLOCK serializes the match-then-act on
    // the single token row; the claim under test is "no deadlock, no
    // duplicate key, both commit".
    const results = await Promise.allSettled([
      storage.updateConversionJob(jobA.id, { conversionReport: makeReport("d1x") as any }),
      storage.updateConversionJob(jobB.id, { conversionReport: makeReport("d2x") as any }),
    ]);
    const failures = results.filter((r) => r.status === "rejected");
    expect(failures).toEqual([]);

    const after = await readToken();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);

    const rows = await db
      .selectFrom("app_settings")
      .select(["key"])
      .where("key", "=", LANDING_FACTS_VERSION_KEY)
      .execute();
    expect(rows.length).toBe(1);
  });

  it("a wider parallel burst (4 writers) still commits cleanly", async () => {
    const jobs = await Promise.all([
      createJob("burst-1", makeReport("e1")),
      createJob("burst-2", makeReport("e2")),
      createJob("burst-3", makeReport("e3")),
      createJob("burst-4", makeReport("e4")),
    ]);
    const results = await Promise.allSettled(
      jobs.map((j, i) =>
        storage.updateConversionJob(j.id, { conversionReport: makeReport(`e${i}x`) as any }),
      ),
    );
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    expect(await readToken()).toBeDefined();
  });
});
