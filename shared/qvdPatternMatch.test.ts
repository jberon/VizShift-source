import { describe, it, expect } from "vitest";
import {
  matchPattern,
  patternSpecificity,
  normalizeQvdDir,
  qvdDirSegments,
  qvdDirsCompatible,
  matchQvdComposite,
  pinContradicted,
  pickBestQvdCandidate,
  canonicalDirPin,
  canonicalShaPin,
  type QvdCompositePin,
} from "./qvdPatternMatch";

/**
 * Task #417 — composite QVD identity. The matcher is the single place that
 * decides which registry mapping covers a QVD reference, with precedence
 * path+fingerprint → path → basename, and AMBIGUITY as a first-class
 * outcome (never silent first-match-wins). These tests pin that contract.
 */

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function entry(
  filenamePattern: string,
  pins: { dir?: string | null; sha?: string | null } = {},
): QvdCompositePin & { id: string } {
  return {
    id: `${filenamePattern}|${pins.dir ?? ""}|${pins.sha ?? ""}`,
    filenamePattern,
    sourceDirPath: pins.dir ?? null,
    contentSha256: pins.sha ?? null,
  };
}

describe("normalizeQvdDir / qvdDirSegments / qvdDirsCompatible", () => {
  it("normalizes backslashes, trailing separators and case", () => {
    expect(normalizeQvdDir("C:\\Qlik\\Data\\")).toBe("c:/qlik/data");
    expect(normalizeQvdDir("lib://Store/Sub//")).toBe("lib://store/sub");
  });

  it("drops navigation-only segments from identity", () => {
    expect(qvdDirSegments("..\\data")).toEqual(["data"]);
    expect(qvdDirSegments("..")).toEqual([]);
    expect(qvdDirSegments(".")).toEqual([]);
  });

  it("treats relative vs absolute spellings of the same folder as compatible (suffix rule)", () => {
    expect(qvdDirsCompatible("Data\\Sales", "C:\\Qlik\\Data\\Sales")).toBe(true);
    expect(qvdDirsCompatible("C:/Qlik/Data/Sales", "data/sales")).toBe(true);
  });

  it("flags genuinely different folders as incompatible", () => {
    expect(qvdDirsCompatible("C:\\Qlik\\Finance", "C:\\Qlik\\Marketing")).toBe(false);
    // Same leaf under different parents is NOT a suffix relationship.
    expect(qvdDirsCompatible("finance/data", "marketing/data")).toBe(false);
  });

  it("treats navigation-only dirs as missing evidence (compatible with anything)", () => {
    expect(qvdDirsCompatible("..", "C:\\Qlik\\Finance")).toBe(true);
  });
});

describe("matchQvdComposite — tiers and exclusion", () => {
  it("returns none when no pattern covers the basename", () => {
    const r = matchQvdComposite([entry("Sales.qvd")], { basename: "Orders.qvd" });
    expect(r.status).toBe("none");
    expect(r.candidates).toEqual([]);
  });

  it("matches a single unpinned entry at basename tier (matched by name only)", () => {
    const r = matchQvdComposite([entry("Sales.qvd")], { basename: "sales.qvd" });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("basename");
  });

  it("dir pin + compatible observed dir ⇒ path tier, and it beats an unpinned sibling", () => {
    const pinned = entry("Sales.qvd", { dir: "\\\\corp\\qlik\\finance" });
    const plain = entry("Sales.qvd");
    const r = matchQvdComposite([plain, pinned], {
      basename: "Sales.qvd",
      dirPaths: ["\\\\corp\\qlik\\finance"],
    });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(pinned.id);
    expect(r.matchedBy).toBe("path");
    // The unpinned survivor is still listed after the winner.
    expect(r.candidates.map((c) => c.id)).toEqual([pinned.id, plain.id]);
  });

  it("dir pin incompatible with EVERY observed dir ⇒ entry excluded", () => {
    const pinned = entry("Sales.qvd", { dir: "\\\\corp\\qlik\\finance" });
    const plain = entry("Sales.qvd");
    const r = matchQvdComposite([pinned, plain], {
      basename: "Sales.qvd",
      dirPaths: ["\\\\corp\\qlik\\marketing"],
    });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(plain.id);
    expect(r.matchedBy).toBe("basename");
  });

  it("dir pin with SOME compatible observed dir survives (mixed evidence is not a contradiction)", () => {
    const pinned = entry("Sales.qvd", { dir: "finance/data" });
    const r = matchQvdComposite([pinned], {
      basename: "Sales.qvd",
      dirPaths: ["marketing/data", "c:/qlik/finance/data"],
    });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("path");
  });

  it("dir pin with no dir evidence ⇒ unverifiable ⇒ basename tier, still matches", () => {
    const pinned = entry("Sales.qvd", { dir: "finance/data" });
    const r = matchQvdComposite([pinned], { basename: "Sales.qvd" });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("basename");
  });

  it("fingerprint pin + matching observed hash ⇒ path_fingerprint beats a dir-pinned sibling", () => {
    const hashPinned = entry("Sales.qvd", { sha: HASH_A });
    const dirPinned = entry("Sales.qvd", { dir: "finance/data" });
    const r = matchQvdComposite([dirPinned, hashPinned], {
      basename: "Sales.qvd",
      dirPaths: ["finance/data"],
      contentSha256s: [HASH_A],
    });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(hashPinned.id);
    expect(r.matchedBy).toBe("path_fingerprint");
  });

  it("fingerprint match wins even when observed dirs contradict the entry's dir pin (bytes don't lie)", () => {
    const both = entry("Sales.qvd", { dir: "finance/data", sha: HASH_A });
    const r = matchQvdComposite([both], {
      basename: "Sales.qvd",
      dirPaths: ["marketing/data"],
      contentSha256s: [HASH_A],
    });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("path_fingerprint");
  });

  it("fingerprint pin + ONE differing observed hash ⇒ provably a different file ⇒ excluded", () => {
    const hashPinned = entry("Sales.qvd", { sha: HASH_A });
    const plain = entry("Sales.qvd");
    const r = matchQvdComposite([hashPinned, plain], {
      basename: "Sales.qvd",
      contentSha256s: [HASH_B],
    });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(plain.id);
  });

  it("fingerprint pin + MULTIPLE observed hashes without the pin ⇒ unverifiable, kept (not excluded)", () => {
    const hashPinned = entry("Sales.qvd", { sha: HASH_A });
    const r = matchQvdComposite([hashPinned], {
      basename: "Sales.qvd",
      contentSha256s: [HASH_B, "c".repeat(64)],
    });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("basename");
  });

  it("hash pin unverifiable but dir pin compatible ⇒ still earns path tier", () => {
    const both = entry("Sales.qvd", { dir: "finance/data", sha: HASH_A });
    const r = matchQvdComposite([both], {
      basename: "Sales.qvd",
      dirPaths: ["finance/data"],
      contentSha256s: [HASH_B, "c".repeat(64)],
    });
    expect(r.status).toBe("matched");
    expect(r.matchedBy).toBe("path");
  });

  it("exact pattern beats glob at the same tier (specificity)", () => {
    const exact = entry("Sales_2024.qvd");
    const glob = entry("Sales_*.qvd");
    const r = matchQvdComposite([glob, exact], { basename: "Sales_2024.qvd" });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(exact.id);
    expect(patternSpecificity("Sales_2024.qvd")).toBeGreaterThan(patternSpecificity("Sales_*.qvd"));
  });

  it("two entries tied at top tier + specificity ⇒ AMBIGUOUS with all contenders, best-first & deterministic", () => {
    const finance = entry("Sales.qvd", { dir: "finance/data" });
    const marketing = entry("Sales.qvd", { dir: "marketing/data" });
    const evidence = {
      basename: "Sales.qvd",
      dirPaths: ["c:/qlik/finance/data", "c:/qlik/marketing/data"],
    };
    const r1 = matchQvdComposite([marketing, finance], evidence);
    const r2 = matchQvdComposite([finance, marketing], evidence);
    expect(r1.status).toBe("ambiguous");
    expect(r1.entry).toBeUndefined();
    expect(r1.candidates.map((c) => c.id)).toEqual(r2.candidates.map((c) => c.id));
    expect(r1.candidates).toHaveLength(2);
  });

  it("two unpinned entries whose globs both cover the name at equal specificity ⇒ ambiguous", () => {
    const a = entry("Sa*.qvd");
    const b = entry("*24.qvd"); // literal length 6 each ("Sa.qvd" vs "24.qvd")
    expect(patternSpecificity(a.filenamePattern)).toBe(patternSpecificity(b.filenamePattern));
    const r = matchQvdComposite([a, b], { basename: "Sales_2024.qvd" });
    expect(r.status).toBe("ambiguous");
  });

  it("a pin RESOLVES what used to be ambiguous: pinned entry wins over its name-only twin", () => {
    const pinned = entry("Sales.qvd", { dir: "finance/data" });
    const plain = entry("Sales.qvd");
    const r = matchQvdComposite([plain, pinned], {
      basename: "Sales.qvd",
      dirPaths: ["finance/data", "marketing/data"],
    });
    expect(r.status).toBe("matched");
    expect(r.entry?.id).toBe(pinned.id);
  });

  it("matchPattern stays the coarse filter — a pin never widens a pattern", () => {
    const pinned = entry("Orders.qvd", { dir: "finance/data" });
    const r = matchQvdComposite([pinned], {
      basename: "Sales.qvd",
      dirPaths: ["finance/data"],
    });
    expect(r.status).toBe("none");
    expect(matchPattern("Orders.qvd", "Sales.qvd")).toBe(false);
  });
});

describe("pinContradicted", () => {
  it("mirrors the matcher's exclusion rules", () => {
    const dirPinned = entry("Sales.qvd", { dir: "finance/data" });
    expect(
      pinContradicted(dirPinned, { basename: "Sales.qvd", dirPaths: ["marketing/data"] }),
    ).toBe(true);
    expect(
      pinContradicted(dirPinned, { basename: "Sales.qvd", dirPaths: ["finance/data"] }),
    ).toBe(false);
    // Missing evidence is unverifiable, NOT contradicted.
    expect(pinContradicted(dirPinned, { basename: "Sales.qvd" })).toBe(false);

    const hashPinned = entry("Sales.qvd", { sha: HASH_A });
    expect(
      pinContradicted(hashPinned, { basename: "Sales.qvd", contentSha256s: [HASH_B] }),
    ).toBe(true);
    expect(
      pinContradicted(hashPinned, { basename: "Sales.qvd", contentSha256s: [HASH_A] }),
    ).toBe(false);
  });

  it("an unpinned entry is never contradicted", () => {
    expect(
      pinContradicted(entry("Sales.qvd"), {
        basename: "Sales.qvd",
        dirPaths: ["anywhere"],
        contentSha256s: [HASH_B],
      }),
    ).toBe(false);
  });
});

describe("pickBestQvdCandidate (advisory only)", () => {
  it("returns the match, the first ambiguous contender, or null", () => {
    const finance = entry("Sales.qvd", { dir: "finance/data" });
    const marketing = entry("Sales.qvd", { dir: "marketing/data" });
    expect(
      pickBestQvdCandidate([finance], { basename: "Sales.qvd" })?.id,
    ).toBe(finance.id);
    const ambiguous = pickBestQvdCandidate([marketing, finance], {
      basename: "Sales.qvd",
      dirPaths: ["finance/data", "marketing/data"],
    });
    expect(ambiguous).not.toBeNull();
    expect(pickBestQvdCandidate([finance], { basename: "Orders.qvd" })).toBeNull();
  });
});

describe("canonicalDirPin / canonicalShaPin — stored-form canonicalization", () => {
  it("spelling variants of the same directory canonicalize to one stored form", () => {
    expect(canonicalDirPin("Finance\\Data\\")).toBe("finance/data");
    expect(canonicalDirPin("finance/data")).toBe("finance/data");
    expect(canonicalDirPin("FINANCE/Data///")).toBe("finance/data");
    expect(canonicalDirPin("  \\\\corp\\Share ")).toBe("//corp/share");
  });

  it("canonical form agrees with the matcher's normalizeQvdDir", () => {
    for (const spelling of ["Finance\\Out", "finance/out/", "FINANCE/OUT"]) {
      expect(canonicalDirPin(spelling)).toBe(normalizeQvdDir(spelling.trim()));
    }
  });

  it("blank / whitespace / separator-only dir pins canonicalize to null", () => {
    expect(canonicalDirPin(null)).toBeNull();
    expect(canonicalDirPin(undefined)).toBeNull();
    expect(canonicalDirPin("")).toBeNull();
    expect(canonicalDirPin("   ")).toBeNull();
    expect(canonicalDirPin("///")).toBeNull();
  });

  it("sha pins lowercase; blanks canonicalize to null", () => {
    const sha = "0123456789ABCDEF".repeat(4);
    expect(canonicalShaPin(sha)).toBe(sha.toLowerCase());
    expect(canonicalShaPin(sha.toLowerCase())).toBe(sha.toLowerCase());
    expect(canonicalShaPin("")).toBeNull();
    expect(canonicalShaPin("   ")).toBeNull();
    expect(canonicalShaPin(null)).toBeNull();
    expect(canonicalShaPin(undefined)).toBeNull();
  });
});
