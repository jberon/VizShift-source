import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildQvdSupplyChain } from "./qvdSupplyChain";
import { storage } from "../storage";
import { buildMaterializedQvdLookup } from "./qvdMaterializedRegistry";
import { buildQvdCollisionGroups } from "./qvdCollisionDetector";
import type { QvdRefRollupRow } from "../storage/qvdSupplyChain";

vi.mock("../storage", () => ({
  storage: {
    getQvdRefRollup: vi.fn(),
    getQvdSupplyChainDetails: vi.fn(),
    listQvdRegistry: vi.fn(),
    listQvdRegistrySuggestions: vi.fn(),
    // Task #417 — identity evidence (dirs + upload hashes) for the
    // composite matcher; shared with the collision detector.
    listQvdCollisionSignals: vi.fn(),
  },
}));

vi.mock("./qvdMaterializedRegistry", () => ({
  buildMaterializedQvdLookup: vi.fn(),
}));

// Task #412 — collision groups are computed by their own unit-tested module;
// here we only care that buildQvdSupplyChain embeds them per file.
vi.mock("./qvdCollisionDetector", () => ({
  buildQvdCollisionGroups: vi.fn(),
}));

const mockStorage = storage as unknown as {
  getQvdRefRollup: ReturnType<typeof vi.fn>;
  getQvdSupplyChainDetails: ReturnType<typeof vi.fn>;
  listQvdRegistry: ReturnType<typeof vi.fn>;
  listQvdRegistrySuggestions: ReturnType<typeof vi.fn>;
  listQvdCollisionSignals: ReturnType<typeof vi.fn>;
};
const mockLookup = vi.mocked(buildMaterializedQvdLookup);
const mockCollisions = vi.mocked(buildQvdCollisionGroups);

function collisionGroup(over: Record<string, unknown> = {}) {
  return {
    basename: "Sales.qvd",
    basenameLower: "sales.qvd",
    reasons: ["directories"],
    dirs: [{ dirPath: "finance/data", jobCount: 2 }],
    dirsOmitted: 0,
    uploads: [],
    uploadsOmitted: 0,
    signature: "f".repeat(64),
    dismissed: false,
    previouslyDismissed: false,
    dismissedBy: null,
    dismissedAt: null,
    dismissalNote: null,
    matchingRegistryEntryIds: [],
    ...over,
  } as any;
}

function rollupRow(overrides: Partial<QvdRefRollupRow> & { basename: string }): QvdRefRollupRow {
  return {
    basenameLower: overrides.basename.toLowerCase(),
    consumerJobs: 1,
    qvdTables: 1,
    realTables: 0,
    placeholderTables: 1,
    placeholderJobs: 1,
    requeueEligibleJobs: 1,
    producerJobs: 0,
    ...overrides,
  } as QvdRefRollupRow;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStorage.getQvdRefRollup.mockResolvedValue([]);
  mockStorage.getQvdSupplyChainDetails.mockResolvedValue({ producers: [], consumers: [] });
  mockStorage.listQvdRegistry.mockResolvedValue([]);
  mockStorage.listQvdRegistrySuggestions.mockResolvedValue([]);
  mockStorage.listQvdCollisionSignals.mockResolvedValue([]);
  mockLookup.mockResolvedValue(null);
  mockCollisions.mockResolvedValue([]);
});

const run = (opts: Partial<Parameters<typeof buildQvdSupplyChain>[0]> = {}) =>
  buildQvdSupplyChain({ limit: 25, offset: 0, ...opts });

describe("outcome precedence", () => {
  it("registry beats snapshot beats placeholder; specificity picks the exact pattern", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "Sales_2024.qvd" }),
      rollupRow({ basename: "Snap.qvd" }),
      rollupRow({ basename: "Naked.qvd" }),
    ]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "wild", filenamePattern: "Sales_*.qvd", upstreamKind: "sql_server", upstreamConfig: {} },
      { id: "exact", filenamePattern: "Sales_2024.qvd", upstreamKind: "postgres", upstreamConfig: {} },
    ]);
    // Snapshot exists for EVERYTHING — mapped file must still say "mapped".
    mockLookup.mockResolvedValue((path: string) =>
      ({ parquetPath: "p", sha256: "s", materializedAt: "2026-08-01T00:00:00.000Z", sourceJobId: "job-1" }) as any,
    );

    const res = await run();
    const byName = new Map(res.files.map((f) => [f.basenameLower, f]));
    expect(byName.get("sales_2024.qvd")).toMatchObject({
      outcome: "mapped",
      registryEntry: { id: "exact" },
      snapshot: null,
    });
    expect(byName.get("snap.qvd")).toMatchObject({
      outcome: "snapshot",
      registryEntry: null,
      snapshot: { materializedAt: "2026-08-01T00:00:00.000Z", sourceJobId: "job-1" },
    });
    expect(res.coverage.mappedFiles).toBe(1);
    expect(res.coverage.snapshotFiles).toBe(2);
  });

  it("treats every unmapped file as placeholder when the snapshot store is off (null lookup)", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([rollupRow({ basename: "A.qvd" })]);
    const res = await run();
    expect(res.files[0].outcome).toBe("placeholder");
    expect(res.coverage.placeholderFiles).toBe(1);
  });
});

describe("coverage math", () => {
  it("sums estate-wide tables and rounds coveragePct to one decimal", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "A.qvd", qvdTables: 2, realTables: 1, placeholderTables: 1 }),
      rollupRow({ basename: "B.qvd", qvdTables: 1, realTables: 0, placeholderTables: 0 }), // manual_review
    ]);
    const res = await run();
    expect(res.coverage).toMatchObject({
      qvdTables: 3,
      realTables: 1,
      placeholderTables: 1,
      manualReviewTables: 1,
      coveragePct: 33.3,
      distinctFiles: 2,
    });
  });

  it("reports null coverage when no QVD tables are recorded", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "StoreOnly.qvd", qvdTables: 0, realTables: 0, placeholderTables: 0, placeholderJobs: 0 }),
    ]);
    const res = await run();
    expect(res.coverage.coveragePct).toBeNull();
  });
});

describe("impact queue", () => {
  it("excludes mapped files and zero-placeholder files; ranks by unlock count then requeue reach", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "Mapped.qvd", placeholderTables: 9 }),
      rollupRow({ basename: "Big.qvd", placeholderTables: 5, requeueEligibleJobs: 1 }),
      rollupRow({ basename: "Tie.qvd", placeholderTables: 3, requeueEligibleJobs: 4 }),
      rollupRow({ basename: "Tie2.qvd", placeholderTables: 3, requeueEligibleJobs: 1 }),
      rollupRow({ basename: "Clean.qvd", placeholderTables: 0, realTables: 1 }),
    ]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "m", filenamePattern: "Mapped.qvd", upstreamKind: "csv", upstreamConfig: {} },
    ]);
    const res = await run();
    expect(res.queue.map((q) => q.basename)).toEqual(["Big.qvd", "Tie.qvd", "Tie2.qvd"]);
    expect(res.queue[0]).toMatchObject({ placeholderTables: 5, outcome: "placeholder" });
  });

  it("caps the queue at 10 and attaches pending suggestions + top producers", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) =>
        rollupRow({ basename: `F${String(i).padStart(2, "0")}.qvd`, placeholderTables: 20 - i }),
      ),
    );
    mockStorage.listQvdRegistrySuggestions.mockResolvedValue([
      { id: "sug-1", filenamePattern: "F00.qvd", upstreamKind: "sql_server", confidence: "high", status: "pending" },
    ]);
    mockStorage.getQvdSupplyChainDetails.mockResolvedValue({
      producers: Array.from({ length: 5 }, (_, i) => ({
        basenameLower: "f00.qvd",
        jobId: `p${i}`,
        jobName: `Producer ${i}`,
        status: "completed",
        completedAt: new Date(2026, 0, i + 1),
        isSampleData: false,
      })),
      consumers: [],
    });
    const res = await run();
    expect(res.queue).toHaveLength(10);
    expect(res.queue[0].pendingSuggestion).toMatchObject({ id: "sug-1", confidence: "high" });
    expect(res.queue[0].producers).toHaveLength(3); // capped
    expect(res.queue[0].producersOmitted).toBe(2);
    // Newest completion first.
    expect(res.queue[0].producers[0].jobId).toBe("p4");
  });
});

describe("files list: filters, pagination, detail shaping", () => {
  it("paginates the sorted list and reports the filtered total", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "A.qvd", placeholderTables: 3 }),
      rollupRow({ basename: "B.qvd", placeholderTables: 2 }),
      rollupRow({ basename: "C.qvd", placeholderTables: 1 }),
    ]);
    const res = await run({ limit: 1, offset: 1 });
    expect(res.total).toBe(3);
    expect(res.files.map((f) => f.basename)).toEqual(["B.qvd"]);
    expect(res.limit).toBe(1);
    expect(res.offset).toBe(1);
  });

  it("?file= drills into one basename (accepts full paths), ?pattern= uses registry glob semantics", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "Sales_2024.qvd" }),
      rollupRow({ basename: "Sales_2025.qvd" }),
      rollupRow({ basename: "Other.qvd" }),
    ]);
    const byFile = await run({ file: "lib://data/SALES_2024.qvd" });
    expect(byFile.files.map((f) => f.basename)).toEqual(["Sales_2024.qvd"]);
    expect(byFile.total).toBe(1);
    expect(byFile.filters.file).toBe("sales_2024.qvd");
    // Coverage and queue stay estate-wide under filters.
    expect(byFile.coverage.distinctFiles).toBe(3);
    expect(byFile.queue.length).toBe(3);

    const byPattern = await run({ pattern: "Sales_*.qvd" });
    expect(byPattern.files.map((f) => f.basename).sort()).toEqual([
      "Sales_2024.qvd",
      "Sales_2025.qvd",
    ]);
  });

  it("shapes consumers with origin, per-file counts, requeue eligibility, and caps", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "Hot.qvd", consumerJobs: 30 }),
    ]);
    mockStorage.getQvdSupplyChainDetails.mockResolvedValue({
      producers: [],
      consumers: [
        {
          basenameLower: "hot.qvd",
          jobId: "j1",
          jobName: "Standalone",
          status: "completed",
          sourceFileType: "qvd",
          completedAt: new Date("2026-08-01T00:00:00.000Z"),
          isSampleData: true,
          qvdTables: 1,
          realTables: 0,
          placeholderTables: 1,
          jobPlaceholderCount: 1,
        },
        {
          basenameLower: "hot.qvd",
          jobId: "j2",
          jobName: "Active app",
          status: "converting",
          sourceFileType: "qvf",
          completedAt: null,
          isSampleData: false,
          qvdTables: 1,
          realTables: 0,
          placeholderTables: 1,
          jobPlaceholderCount: 1,
        },
        ...Array.from({ length: 26 }, (_, i) => ({
          basenameLower: "hot.qvd",
          jobId: `bulk${i}`,
          jobName: `Bulk ${i}`,
          status: "completed",
          sourceFileType: "qvf",
          completedAt: null,
          isSampleData: false,
          qvdTables: 1,
          realTables: 1,
          placeholderTables: 0,
          jobPlaceholderCount: 0,
        })),
      ],
    });
    const res = await run();
    const file = res.files[0];
    expect(file.consumers).toHaveLength(25);
    expect(file.consumersOmitted).toBe(3); // 28 total
    const j1 = file.consumers.find((c) => c.jobId === "j1")!;
    expect(j1).toMatchObject({
      origin: "standalone_upload",
      isSampleData: true,
      requeueEligible: true,
      completedAt: "2026-08-01T00:00:00.000Z",
    });
    const j2 = file.consumers.find((c) => c.jobId === "j2")!;
    expect(j2).toMatchObject({ origin: "in_app_load", requeueEligible: false }); // active status
  });

  it("fetches details only for page ∪ queue files", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "P1.qvd", placeholderTables: 5 }),
      rollupRow({ basename: "P2.qvd", placeholderTables: 4 }),
    ]);
    await run({ limit: 1, offset: 0 });
    const keys = mockStorage.getQvdSupplyChainDetails.mock.calls[0][0] as string[];
    // Page = [P1]; queue = [P1, P2] → union.
    expect(keys.sort()).toEqual(["p1.qvd", "p2.qvd"]);
  });
});

describe("collision embedding (Task #412)", () => {
  it("attaches the group to its file, nulls elsewhere, and counts only active groups", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([
      rollupRow({ basename: "Sales.qvd" }),
      rollupRow({ basename: "Clean.qvd" }),
      rollupRow({ basename: "Waved.qvd" }),
    ]);
    mockCollisions.mockResolvedValue([
      collisionGroup(),
      collisionGroup({
        basename: "Waved.qvd",
        basenameLower: "waved.qvd",
        dismissed: true,
        dismissalNote: "same file",
      }),
    ]);
    const res = await run();
    const byName = new Map(res.files.map((f) => [f.basenameLower, f]));
    expect(byName.get("sales.qvd")!.collision).toMatchObject({
      reasons: ["directories"],
      dirs: [{ dirPath: "finance/data", jobCount: 2 }],
      dismissed: false,
    });
    // matchingRegistryEntryIds is registry-page detail — not in the embed.
    expect((byName.get("sales.qvd")!.collision as any).matchingRegistryEntryIds).toBeUndefined();
    expect(byName.get("clean.qvd")!.collision).toBeNull();
    expect(byName.get("waved.qvd")!.collision).toMatchObject({
      dismissed: true,
      dismissalNote: "same file",
    });
    expect(res.coverage.collisionFiles).toBe(1);
  });
});

describe("composite identity (Task #417)", () => {
  const signal = (over: Record<string, unknown> = {}) => ({
    jobId: "j1",
    jobName: "Job 1",
    isSampleData: false,
    relation: "ref",
    basename: "Sales.qvd",
    basenameLower: "sales.qvd",
    dirPaths: [],
    contentSha256: null,
    qvdTableName: null,
    ...over,
  });

  it("labels a pin-less binding as matched by name only", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([rollupRow({ basename: "Sales.qvd" })]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "e1", filenamePattern: "Sales.qvd", upstreamKind: "sql_server", upstreamConfig: {}, sourceDirPath: null, contentSha256: null },
    ]);
    const res = await run();
    expect(res.files[0].registryMatch).toMatchObject({
      status: "matched",
      matchedBy: "basename",
      matchedByNameOnly: true,
    });
  });

  it("dir evidence promotes a dir-pinned mapping to a path match (not name-only)", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([rollupRow({ basename: "Sales.qvd" })]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "e1", filenamePattern: "Sales.qvd", upstreamKind: "sql_server", upstreamConfig: {}, sourceDirPath: "finance/data", contentSha256: null },
    ]);
    mockStorage.listQvdCollisionSignals.mockResolvedValue([
      signal({ dirPaths: ["c:/qlik/finance/data"] }),
    ]);
    const res = await run();
    expect(res.files[0].registryMatch).toMatchObject({
      status: "matched",
      matchedBy: "path",
      matchedByNameOnly: false,
    });
    expect(res.files[0].outcome).toBe("mapped");
  });

  it("a contradicted dir pin unbinds the mapping — file falls back honestly", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([rollupRow({ basename: "Sales.qvd" })]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "e1", filenamePattern: "Sales.qvd", upstreamKind: "sql_server", upstreamConfig: {}, sourceDirPath: "finance/data", contentSha256: null },
    ]);
    mockStorage.listQvdCollisionSignals.mockResolvedValue([
      signal({ dirPaths: ["c:/qlik/marketing/data"] }),
    ]);
    const res = await run();
    expect(res.files[0].registryMatch.status).toBe("none");
    expect(res.files[0].outcome).toBe("placeholder");
    expect(res.files[0].registryEntry).toBeNull();
  });

  it("ambiguity surfaces candidates, blocks the snapshot fallback, and counts in coverage", async () => {
    mockStorage.getQvdRefRollup.mockResolvedValue([rollupRow({ basename: "Sales.qvd" })]);
    mockStorage.listQvdRegistry.mockResolvedValue([
      { id: "fin", filenamePattern: "Sales.qvd", upstreamKind: "sql_server", upstreamConfig: {}, sourceDirPath: "finance/data", contentSha256: null },
      { id: "mkt", filenamePattern: "Sales.qvd", upstreamKind: "postgres", upstreamConfig: {}, sourceDirPath: "marketing/data", contentSha256: null },
    ]);
    mockStorage.listQvdCollisionSignals.mockResolvedValue([
      signal({ jobId: "j1", dirPaths: ["finance/data"] }),
      signal({ jobId: "j2", dirPaths: ["marketing/data"] }),
    ]);
    // Snapshot exists — ambiguity must still refuse it (same identity confusion).
    mockLookup.mockResolvedValue(() =>
      ({ parquetPath: "p", sha256: "s", materializedAt: "2026-08-01T00:00:00.000Z", sourceJobId: "job-1" }) as any,
    );
    const res = await run();
    const f = res.files[0];
    expect(f.outcome).toBe("placeholder");
    expect(f.snapshot).toBeNull();
    expect(f.registryMatch.status).toBe("ambiguous");
    expect(f.registryMatch.candidates?.map((c: any) => c.id).sort()).toEqual(["fin", "mkt"]);
    expect(res.coverage.ambiguousFiles).toBe(1);
  });
});
