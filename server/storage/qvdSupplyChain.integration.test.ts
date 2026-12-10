import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";

/**
 * Task #400 — supply-chain rollup against a REAL sqlite database, seeded
 * through the actual storage write paths (createConversionJob →
 * updateConversionJob stamps job_qvd_index transactionally, including the
 * per-basename fidelity columns from migration 0003).
 *
 * Honesty contracts under test:
 *  - producers count ONLY completed / completed_unverified jobs (a failed
 *    STORE is not a converted producer);
 *  - requeue eligibility = job-level placeholder gate + non-active status
 *    (findJobsAffectedByRegistryEntry parity), so failed jobs count and
 *    pending jobs don't;
 *  - "unlocks N" sums PER-BASENAME placeholder attribution, so a job that
 *    placeholders two different files credits each file only with its own
 *    tables — and a file loaded with real fidelity contributes zero;
 *  - casing differences across scripts group under one basename_lower.
 */
let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-supplychain-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // applies 0001..0003 (fidelity columns)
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

function makeReport(opts: {
  loadScript?: string | null;
  placeholder?: number;
  fidelityTables?: Array<Record<string, unknown>>;
}): unknown {
  return {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 1,
    },
    ...(opts.loadScript === undefined || opts.loadScript === null
      ? {}
      : {
          qvdMetadata: {
            tableName: "T",
            creator: "it",
            creationTime: "2026-01-01",
            recordCount: 1,
            fieldCount: 1,
            loadScript: opts.loadScript,
          },
        }),
    ...(opts.placeholder === undefined && opts.fidelityTables === undefined
      ? {}
      : {
          mFidelity: {
            ...(opts.fidelityTables ? { tables: opts.fidelityTables } : {}),
            counts: { placeholder: opts.placeholder ?? 0 },
          },
        }),
  };
}

async function seedJob(opts: {
  name: string;
  status?: string;
  loadScript?: string | null;
  placeholder?: number;
  fidelityTables?: Array<Record<string, unknown>>;
  completedAt?: Date | null;
}): Promise<string> {
  const storage = await getStorage();
  const job = await storage.createConversionJob({
    name: opts.name,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: `${opts.name}.qvf`,
    sourceFileSize: 10,
    sourceFileType: "qvf",
    sourceFilePath: `/it/${opts.name}`,
    submittedBy: "it-suite",
  } as any);
  await storage.updateConversionJob(job.id, {
    ...(opts.status ? { status: opts.status as any } : {}),
    completedAt: opts.completedAt === undefined ? new Date() : opts.completedAt,
    conversionReport: makeReport({
      loadScript: opts.loadScript,
      placeholder: opts.placeholder,
      fidelityTables: opts.fidelityTables,
    }) as any,
  });
  return job.id;
}

const qvd = (name: string, fidelity: string, table: string) => ({
  tableName: table,
  fidelity,
  sourceKind: "qvd",
  qvdBasename: name,
});

let jobA: string; // completed — loads sales(2 placeholder) + regions(1 real), stores staging
let jobB: string; // completed_unverified — loads SALES.QVD (1 placeholder, casing variant)
let jobC: string; // failed — loads sales (1 placeholder), stores staging (must NOT count as producer)
let jobD: string; // pending (active) — loads sales (1 placeholder) — excluded from requeue eligibility
let jobE: string; // completed — pure producer of staging, zero placeholders

beforeAll(async () => {
  jobA = await seedJob({
    name: "App Alpha",
    status: "completed",
    loadScript: [
      "S1: LOAD * FROM [lib://data/sales.qvd] (qvd);",
      "S2: LOAD * FROM [lib://data/sales.qvd] (qvd);",
      "R: LOAD * FROM [lib://data/regions.qvd] (qvd);",
      "STORE S1 INTO [lib://out/staging.qvd] (qvd);",
    ].join("\n"),
    placeholder: 2,
    fidelityTables: [
      qvd("sales.qvd", "placeholder", "S1"),
      qvd("sales.qvd", "placeholder", "S2"),
      qvd("regions.qvd", "real", "R"),
    ],
  });
  jobB = await seedJob({
    name: "App Beta",
    status: "completed_unverified",
    loadScript: "SB: LOAD * FROM [lib://data/SALES.QVD] (qvd);",
    placeholder: 1,
    fidelityTables: [qvd("SALES.QVD", "placeholder", "SB")],
  });
  jobC = await seedJob({
    name: "App Gamma",
    status: "failed",
    loadScript: [
      "SC: LOAD * FROM [lib://data/sales.qvd] (qvd);",
      "STORE SC INTO [lib://out/staging.qvd] (qvd);",
    ].join("\n"),
    placeholder: 1,
    fidelityTables: [qvd("sales.qvd", "placeholder", "SC")],
  });
  jobD = await seedJob({
    name: "App Delta",
    // status stays "pending" — active jobs must not be requeue-eligible
    loadScript: "SD: LOAD * FROM [lib://data/sales.qvd] (qvd);",
    placeholder: 1,
    fidelityTables: [qvd("sales.qvd", "placeholder", "SD")],
    completedAt: null,
  });
  jobE = await seedJob({
    name: "App Epsilon",
    status: "completed",
    loadScript: [
      "SE: LOAD 1 AS X INLINE [X\n1];",
      "STORE SE INTO [lib://out/staging.qvd] (qvd);",
    ].join("\n"),
    placeholder: 0,
    fidelityTables: [],
  });
}, 60_000);

describe("getQvdRefRollup (real sqlite)", () => {
  it("attributes per-basename fidelity sums and distinct-job counts honestly", async () => {
    const storage = await getStorage();
    const rollup = await storage.getQvdRefRollup();
    const byKey = new Map(rollup.map((r) => [r.basenameLower, r]));

    const sales = byKey.get("sales.qvd");
    expect(sales).toBeDefined();
    expect(sales!.basename.toLowerCase()).toBe("sales.qvd");
    expect(sales!.consumerJobs).toBe(4); // A, B, C, D
    expect(sales!.qvdTables).toBe(5); // 2+1+1+1
    expect(sales!.realTables).toBe(0);
    expect(sales!.placeholderTables).toBe(5);
    expect(sales!.placeholderJobs).toBe(4);
    // Requeue parity: failed counts (non-active), pending does NOT.
    expect(sales!.requeueEligibleJobs).toBe(3); // A, B, C — not D
    expect(sales!.producerJobs).toBe(0);

    const regions = byKey.get("regions.qvd");
    expect(regions).toMatchObject({
      consumerJobs: 1,
      qvdTables: 1,
      realTables: 1,
      placeholderTables: 0,
      placeholderJobs: 0,
      // Job-level gate parity: A has placeholders elsewhere, so a regions
      // mapping would still offer to requeue A.
      requeueEligibleJobs: 1,
      producerJobs: 0,
    });

    const staging = byKey.get("staging.qvd");
    expect(staging).toBeDefined();
    // STORE targets get ref rows too (script "touches" them) — A, C, E.
    expect(staging!.consumerJobs).toBe(3);
    expect(staging!.qvdTables).toBe(0); // nothing LOADs staging.qvd
    expect(staging!.placeholderTables).toBe(0);
    // Producer honesty: failed Gamma is NOT a producer.
    expect(staging!.producerJobs).toBe(2); // A, E
  });
});

describe("getQvdSupplyChainDetails (real sqlite)", () => {
  it("returns completed-only producers and all-status consumers with per-row counts", async () => {
    const storage = await getStorage();
    const details = await storage.getQvdSupplyChainDetails([
      "STAGING.QVD", // normalization: caller casing must not matter
      "sales.qvd",
    ]);

    const stagingProducers = details.producers.filter((p) => p.basenameLower === "staging.qvd");
    expect(stagingProducers.map((p) => p.jobId).sort()).toEqual([jobA, jobE].sort());
    expect(stagingProducers.every((p) => p.jobName.length > 0)).toBe(true);
    expect(details.producers.some((p) => p.jobId === jobC)).toBe(false); // failed

    const salesConsumers = details.consumers.filter((c) => c.basenameLower === "sales.qvd");
    expect(salesConsumers.map((c) => c.jobId).sort()).toEqual(
      [jobA, jobB, jobC, jobD].sort(),
    );
    const aRow = salesConsumers.find((c) => c.jobId === jobA)!;
    expect(aRow).toMatchObject({
      qvdTables: 2,
      realTables: 0,
      placeholderTables: 2,
      jobPlaceholderCount: 2,
      status: "completed",
    });
    const dRow = salesConsumers.find((c) => c.jobId === jobD)!;
    expect(dRow.status).toBe("pending");
    expect(dRow.jobPlaceholderCount).toBe(1);
  });

  it("returns empty results for an empty key list without querying", async () => {
    const storage = await getStorage();
    expect(await storage.getQvdSupplyChainDetails([])).toEqual({
      producers: [],
      consumers: [],
    });
    expect(await storage.getQvdSupplyChainDetails(["  ", ""])).toEqual({
      producers: [],
      consumers: [],
    });
  });
});
