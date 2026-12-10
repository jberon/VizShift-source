import { describe, it, expect } from "vitest";

/**
 * Task #412 — pure detector rules. The expensive mistake is a FALSE alarm
 * (ops learns to ignore the banner), so half these tests pin the
 * suppressions: suffix-compatible dirs, refresh exoneration, null evidence.
 */

import { computeQvdCollisions } from "./qvdCollisionDetector";
import type {
  QvdCollisionDismissalRow,
  QvdCollisionSignalRow,
} from "../storage/qvdCollisions";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

let jobSeq = 0;
function sig(over: Partial<QvdCollisionSignalRow> = {}): QvdCollisionSignalRow {
  jobSeq += 1;
  return {
    jobId: `job-${jobSeq}`,
    jobName: `Job ${jobSeq}`,
    isSampleData: false,
    relation: "ref",
    basename: "Sales.qvd",
    basenameLower: "sales.qvd",
    dirPaths: [],
    contentSha256: null,
    qvdTableName: null,
    ...over,
  };
}

describe("computeQvdCollisions — directory rule", () => {
  it("returns nothing when there is no evidence at all", () => {
    expect(computeQvdCollisions([sig(), sig()], [])).toEqual([]);
  });

  it("suppresses relative-vs-absolute spellings of the same folder (suffix rule)", () => {
    const rows = [
      sig({ dirPaths: ["Data"] }),
      sig({ dirPaths: ["C:\\Qlik\\Data"] }),
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("flags folders that definitely differ", () => {
    const rows = [
      sig({ dirPaths: ["lib://finance/data"] }),
      sig({ dirPaths: ["lib://marketing/data"] }),
      sig({ dirPaths: ["lib://finance/data"] }),
    ];
    const groups = computeQvdCollisions(rows, []);
    expect(groups).toHaveLength(1);
    expect(groups[0].reasons).toEqual(["directories"]);
    // Sorted by distinct-job count, most jobs first.
    expect(groups[0].dirs).toEqual([
      { dirPath: "lib://finance/data", jobCount: 2, pinnedEntryId: null },
      { dirPath: "lib://marketing/data", jobCount: 1, pinnedEntryId: null },
    ]);
    expect(groups[0].dismissed).toBe(false);
    expect(groups[0].previouslyDismissed).toBe(false);
  });

  it("treats backslash/case variants as the same folder", () => {
    const rows = [
      sig({ dirPaths: ["Data\\Finance"] }),
      sig({ dirPaths: ["data/finance/"] }),
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("ignores navigation-only dirs ('..') — no identity, no conflict", () => {
    const rows = [sig({ dirPaths: [".."] }), sig({ dirPaths: ["finance"] })];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("drops './' prefixes when comparing ('./data' ≡ 'data')", () => {
    const rows = [sig({ dirPaths: ["./data"] }), sig({ dirPaths: ["data"] })];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("caps displayed dirs and reports the omitted count", () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      sig({ dirPaths: [`root${i}/data${i}`] }),
    );
    const groups = computeQvdCollisions(rows, []);
    expect(groups).toHaveLength(1);
    expect(groups[0].dirs).toHaveLength(6);
    expect(groups[0].dirsOmitted).toBe(2);
  });
});

describe("computeQvdCollisions — content rules", () => {
  it("flags two distinct hashes as a content conflict", () => {
    const rows = [
      sig({ contentSha256: HASH_A, qvdTableName: "Sales" }),
      sig({ contentSha256: HASH_B }), // no table name ⇒ no exoneration
    ];
    const groups = computeQvdCollisions(rows, []);
    expect(groups).toHaveLength(1);
    expect(groups[0].reasons).toEqual(["content"]);
    expect(groups[0].uploads).toHaveLength(2);
    expect(groups[0].uploads.map((u) => u.sha256Prefix)).toContain(HASH_A.slice(0, 12));
  });

  it("exonerates distinct hashes when every upload names the SAME table (data refresh)", () => {
    const rows = [
      sig({ contentSha256: HASH_A, qvdTableName: "Sales" }),
      sig({ contentSha256: HASH_B, qvdTableName: "sales" }), // case-insensitive
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("does not flag the same hash uploaded twice", () => {
    const rows = [
      sig({ contentSha256: HASH_A, qvdTableName: "Sales" }),
      sig({ contentSha256: HASH_A.toUpperCase(), qvdTableName: "Sales" }),
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });

  it("flags distinct table names even without hashes", () => {
    const rows = [
      sig({ qvdTableName: "Sales" }),
      sig({ qvdTableName: "Margin" }),
    ];
    const groups = computeQvdCollisions(rows, []);
    expect(groups).toHaveLength(1);
    expect(groups[0].reasons).toEqual(["table_names"]);
  });

  it("reports both reasons when hashes AND table names conflict", () => {
    const rows = [
      sig({ contentSha256: HASH_A, qvdTableName: "Sales" }),
      sig({ contentSha256: HASH_B, qvdTableName: "Margin" }),
    ];
    const groups = computeQvdCollisions(rows, []);
    expect(groups[0].reasons).toEqual(["content", "table_names"]);
  });

  it("never counts missing evidence as distinct", () => {
    const rows = [
      sig({ contentSha256: HASH_A, qvdTableName: "Sales" }),
      sig(), // ref row without content facts
      sig({ dirPaths: [] }),
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });
});

describe("computeQvdCollisions — dismissals & signatures", () => {
  const conflictingRows = () => [
    sig({ dirPaths: ["finance/data"], jobId: "j-a", jobName: "A" }),
    sig({ dirPaths: ["marketing/data"], jobId: "j-b", jobName: "B" }),
  ];

  it("produces a stable signature regardless of row order", () => {
    const rows = conflictingRows();
    const a = computeQvdCollisions(rows, [])[0].signature;
    const b = computeQvdCollisions([...rows].reverse(), [])[0].signature;
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("marks a group dismissed when the stored signature matches current evidence", () => {
    const rows = conflictingRows();
    const signature = computeQvdCollisions(rows, [])[0].signature;
    const dismissal: QvdCollisionDismissalRow = {
      basenameLower: "sales.qvd",
      signature,
      dismissedBy: "admin-1",
      note: "same nightly extract",
      dismissedAt: "2026-08-21T12:00:00.000Z",
    };
    const groups = computeQvdCollisions(rows, [dismissal]);
    expect(groups).toHaveLength(1);
    expect(groups[0].dismissed).toBe(true);
    expect(groups[0].previouslyDismissed).toBe(false);
    expect(groups[0].dismissedBy).toBe("admin-1");
    expect(groups[0].dismissalNote).toBe("same nightly extract");
  });

  it("resurfaces the warning when new evidence changes the signature", () => {
    const rows = conflictingRows();
    const oldSignature = computeQvdCollisions(rows, [])[0].signature;
    const withNewEvidence = [...rows, sig({ dirPaths: ["hr/data"], jobId: "j-c" })];
    const groups = computeQvdCollisions(withNewEvidence, [
      {
        basenameLower: "sales.qvd",
        signature: oldSignature,
        dismissedBy: "admin-1",
        note: null,
        dismissedAt: "2026-08-01T00:00:00.000Z",
      },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].dismissed).toBe(false);
    expect(groups[0].previouslyDismissed).toBe(true);
    expect(groups[0].signature).not.toBe(oldSignature);
  });

  it("sorts active warnings before dismissed ones, then alphabetically", () => {
    const zebra = [
      sig({ basename: "Zebra.qvd", basenameLower: "zebra.qvd", dirPaths: ["a/x"] }),
      sig({ basename: "Zebra.qvd", basenameLower: "zebra.qvd", dirPaths: ["b/y"] }),
    ];
    const alpha = [
      sig({ basename: "Alpha.qvd", basenameLower: "alpha.qvd", dirPaths: ["c/x"] }),
      sig({ basename: "Alpha.qvd", basenameLower: "alpha.qvd", dirPaths: ["d/y"] }),
    ];
    const alphaSignature = computeQvdCollisions(alpha, [])[0].signature;
    const groups = computeQvdCollisions([...zebra, ...alpha], [
      {
        basenameLower: "alpha.qvd",
        signature: alphaSignature,
        dismissedBy: null,
        note: null,
        dismissedAt: null,
      },
    ]);
    expect(groups.map((g) => `${g.basenameLower}:${g.dismissed}`)).toEqual([
      "zebra.qvd:false",
      "alpha.qvd:true",
    ]);
  });

  it("keeps basenames independent — evidence never bleeds across files", () => {
    const rows = [
      sig({ basename: "One.qvd", basenameLower: "one.qvd", dirPaths: ["fin/data"] }),
      sig({ basename: "Two.qvd", basenameLower: "two.qvd", dirPaths: ["mkt/data"] }),
    ];
    expect(computeQvdCollisions(rows, [])).toEqual([]);
  });
});

describe("computeQvdCollisions — registry pin annotation (Task #417)", () => {
  it("marks the dir origin covered by a dir-pinned mapping; the unpinned origin stays mappable", () => {
    const rows = [
      sig({ dirPaths: ["lib://finance/data"] }),
      sig({ dirPaths: ["lib://marketing/data"] }),
    ];
    const registry = [
      {
        id: "e-fin",
        filenamePattern: "Sales.qvd",
        sourceDirPath: "finance/data",
        contentSha256: null,
      },
    ];
    const groups = computeQvdCollisions(rows, [], registry);
    expect(groups).toHaveLength(1);
    const byDir = new Map(groups[0].dirs.map((d) => [d.dirPath, d.pinnedEntryId]));
    expect(byDir.get("lib://finance/data")).toBe("e-fin");
    expect(byDir.get("lib://marketing/data")).toBeNull();
  });

  it("marks the upload origin whose hash matches a fingerprint pin and exposes the full sha", () => {
    const rows = [
      sig({ relation: "ref", contentSha256: HASH_A }),
      sig({ relation: "ref", contentSha256: HASH_B }),
    ];
    const registry = [
      {
        id: "e-hash",
        filenamePattern: "Sales.qvd",
        sourceDirPath: null,
        contentSha256: HASH_A.toUpperCase(), // pin casing must not matter
      },
    ];
    const groups = computeQvdCollisions(rows, [], registry);
    expect(groups).toHaveLength(1);
    const byHash = new Map(groups[0].uploads.map((u) => [u.sha256, u.pinnedEntryId]));
    expect(byHash.get(HASH_A)).toBe("e-hash");
    expect(byHash.get(HASH_B)).toBeNull();
    // Full sha rides along so the UI can prefill a fingerprint pin.
    expect(groups[0].uploads.every((u) => u.sha256 === null || u.sha256.length === 64)).toBe(true);
  });

  it("a pin for a DIFFERENT basename never annotates this group's origins", () => {
    const rows = [
      sig({ dirPaths: ["finance/data"] }),
      sig({ dirPaths: ["marketing/data"] }),
    ];
    const registry = [
      {
        id: "e-other",
        filenamePattern: "Other.qvd",
        sourceDirPath: "finance/data",
        contentSha256: null,
      },
    ];
    const groups = computeQvdCollisions(rows, [], registry);
    expect(groups).toHaveLength(1);
    expect(groups[0].dirs.every((d) => d.pinnedEntryId === null)).toBe(true);
  });

  it("registry pins do not change the evidence signature — dismissals stay valid", () => {
    const rows = [
      sig({ dirPaths: ["finance/data"] }),
      sig({ dirPaths: ["marketing/data"] }),
    ];
    const bare = computeQvdCollisions(rows, [])[0].signature;
    const pinned = computeQvdCollisions(rows, [], [
      {
        id: "e-fin",
        filenamePattern: "Sales.qvd",
        sourceDirPath: "finance/data",
        contentSha256: null,
      },
    ])[0].signature;
    expect(pinned).toBe(bare);
  });
});
