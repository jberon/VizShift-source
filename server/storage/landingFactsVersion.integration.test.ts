/**
 * Task #504 — landing-facts version stamp, proven against a REAL sqlite
 * database (same boot path as production single-user mode; no storage
 * mocks). Pins the honesty contract end to end:
 *
 *   1. the token row appears/changes ONLY with landing-facts input
 *      writes (report create/rewrite/clear, job deletion) — never for
 *      progress-only job updates;
 *   2. the stamp rides THE SAME transaction as the input write (a
 *      committed write is always accompanied by a committed bump);
 *   3. the memoized `landingFactsForEntries` read therefore reflects a
 *      report rewrite on the very next call, with NO manual cache
 *      invalidation — freshness verdicts can never outlive the rows
 *      they summarize.
 *
 * Mirrors the journey test's sqlite harness (tmpdir DB + provider/boot
 * resets); everything under test is the real code.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Runtime = typeof import("../services/fabricMovementRuntime");
type RegistryEntry = Parameters<Runtime["landingFactsForEntries"]>[1][number];

let tmp: string;
let storage: (typeof import("./index"))["storage"];
let rt: Runtime;
let LANDING_FACTS_VERSION_KEY: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-landingver-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
  ({ storage } = await import("./index"));
  rt = await import("../services/fabricMovementRuntime");
  ({ LANDING_FACTS_VERSION_KEY } = await import("./landingFactsVersion"));
  rt.invalidateLandingFactsCache();
}, 120_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function readToken(): Promise<string | undefined> {
  const row = await storage.getAppSetting(LANDING_FACTS_VERSION_KEY);
  return row?.value;
}

/**
 * A completed standalone-QVD conversion whose landing spec matches
 * `registryEntry(tag)` — same fixture family as the movement route
 * tests. `tag` keeps each test's landing identity (QVD basename + table)
 * disjoint: canonical-copy selection tie-breaks across ALL jobs claiming
 * the same landing item, so shared identities would leak facts between
 * tests.
 */
function landingReport(tag: string, recordCount: number) {
  return {
    summary: {
      totalExpressions: 0,
      convertedCount: 0,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 0,
    },
    mFidelity: {
      tables: [
        {
          tableName: `fact_${tag}`,
          fidelity: "real",
          sourceKind: "qvd",
          provenance: "standalone_upload",
          qvdBasename: `${tag}_2026.qvd`,
        },
      ],
      dataSources: [
        {
          name: `${tag}_2026.qvd`,
          type: "file",
          kind: "qvd",
          upstreamKind: "sql_server",
          registryBound: true,
          server: "corp-sql01.example.org",
          database: "EDW",
          schema: "dbo",
          sourceTable: `fact_${tag}`,
        },
      ],
      counts: { real: 1, placeholder: 0 },
    },
    dataTypeMapping: [
      { sourceField: "ClaimID", sourceType: "INTEGER", targetField: "ClaimID", targetType: "Int64" },
    ],
    qvdMetadata: {
      tableName: `fact_${tag}`,
      creator: "QlikServer",
      creationTime: "2026-07-01 04:12:00",
      recordCount,
      fieldCount: 1,
    },
  };
}

function registryEntry(tag: string): RegistryEntry {
  return {
    id: `reg-${tag}`,
    filenamePattern: `${tag}_*.qvd`,
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "corp-sql01.example.org",
      database: "EDW",
      schema: "dbo",
      table: `fact_${tag}`,
    },
    sourceDirPath: null,
    contentSha256: null,
    notes: null,
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastVerification: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as unknown as RegistryEntry;
}

const baseJob = {
  status: "completed",
  sourceFileName: "sales_2026.qvd",
  sourceFileSize: 2048,
  sourceFileType: "qvd",
  sourceFilePath: "/tmp/sales_2026.qvd",
} as const;

describe("landing-facts version stamp (real sqlite)", () => {
  it("no report, no stamp: creating a report-less job leaves the version row absent", async () => {
    expect(await readToken()).toBeUndefined();
    await storage.createConversionJob({ ...baseJob, name: "no-report job", status: "pending" } as never);
    expect(await readToken()).toBeUndefined();
  });

  it("report writes stamp a fresh token; progress-only updates never do", async () => {
    const job = await storage.createConversionJob({
      ...baseJob,
      name: "landing job",
      conversionReport: landingReport("b", 123456),
    } as never);
    const t1 = await readToken();
    expect(t1).toBeDefined();

    // Report rewrite → new token.
    await storage.updateConversionJob(job.id, {
      conversionReport: landingReport("b", 222222) as never,
    });
    const t2 = await readToken();
    expect(t2).toBeDefined();
    expect(t2).not.toBe(t1);

    // Progress/status-only update → same token (facts unchanged; the
    // memo may keep serving).
    await storage.updateConversionJob(job.id, { progress: 50, status: "converting" } as never);
    expect(await readToken()).toBe(t2);

    // Clearing the report REMOVES landing evidence → new token.
    await storage.updateConversionJob(job.id, { conversionReport: null as never });
    const t3 = await readToken();
    expect(t3).not.toBe(t2);
  });

  it("deleteConversionJobs stamps in the same transaction as the deletion", async () => {
    const doomed = await storage.createConversionJob({
      ...baseJob,
      name: "doomed job",
      conversionReport: landingReport("c", 1),
    } as never);
    const before = await readToken();
    await storage.deleteConversionJobs([doomed.id]);
    const after = await readToken();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
    expect(await storage.getConversionJob(doomed.id)).toBeUndefined();
  });

  it("a warm memo reflects a report rewrite on the next read — no manual invalidation", async () => {
    const job = await storage.createConversionJob({
      ...baseJob,
      name: "cached landing job",
      conversionReport: landingReport("sales", 123456),
    } as never);
    const entry = registryEntry("sales");

    // Cold read builds and memoizes.
    const first = await rt.landingFactsForEntries(rt.SYSTEM_SCOPE, [entry]);
    expect(first.get("reg-sales")?.recordCount).toBe(123456);
    // Warm read (token unchanged) — same facts.
    const second = await rt.landingFactsForEntries(rt.SYSTEM_SCOPE, [entry]);
    expect(second.get("reg-sales")?.recordCount).toBe(123456);

    // The rewrite bumps the token in its own transaction, so the very
    // next cached-path read rebuilds — nothing here touches the cache.
    await storage.updateConversionJob(job.id, {
      conversionReport: landingReport("sales", 654321) as never,
    });
    const third = await rt.landingFactsForEntries(rt.SYSTEM_SCOPE, [entry]);
    expect(third.get("reg-sales")?.recordCount).toBe(654321);
  });
});
