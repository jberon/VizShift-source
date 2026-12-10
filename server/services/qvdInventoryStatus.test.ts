/**
 * Task #449 — unit tests for the QVD-inventory confirmation status module.
 *
 * Contract under test:
 *   - Only the three INDIRECTION caveats flag an app (includes, $-expansion,
 *     control flow); `no_statements_recognized` is a parse problem, not
 *     indirect references, and must never flag.
 *   - Status is sha256-bound: a confirmation made against different script
 *     text is stale — status returns to "unconfirmed" automatically.
 *   - Manual path parsing applies the SAME gates as the automatic extractor
 *     (.qvd suffix, basename/dir length caps) so a reviewer can never add a
 *     row the scan itself would have refused.
 */
import { describe, it, expect } from "vitest";
import {
  deriveQvdInventoryStatus,
  describeQvdInventoryCaveats,
  hashLoadScript,
  parseManualQvdPath,
  parseStoredAddedRefs,
  qvdInventoryCaveats,
} from "./qvdInventoryStatus";
import { MAX_INDEXED_BASENAME_LENGTH } from "./jobQvdIndex";

const CLEAN = "LOAD A FROM [lib://Extracts/Sales.qvd] (qvd);";
const DOLLAR = "SET vDir = lib://Extracts;\nLOAD A FROM [$(vDir)/Sales.qvd] (qvd);";
const LOOP = "FOR i = 1 TO 3\nLOAD A FROM [lib://X/f.qvd] (qvd);\nNEXT";
const INCLUDE = "$(Include=lib://Scripts/common.qvs);\nLOAD A FROM [lib://X/a.qvd] (qvd);";

describe("qvdInventoryCaveats", () => {
  it("returns [] for empty/clean scripts", () => {
    expect(qvdInventoryCaveats(null)).toEqual([]);
    expect(qvdInventoryCaveats("")).toEqual([]);
    expect(qvdInventoryCaveats("   ")).toEqual([]);
    expect(qvdInventoryCaveats(CLEAN)).toEqual([]);
  });

  it("flags $-expansion, control flow, and unfetched includes", () => {
    expect(qvdInventoryCaveats(DOLLAR).map((c) => c.code)).toEqual([
      "dollar_expansion_not_evaluated",
    ]);
    expect(qvdInventoryCaveats(LOOP).map((c) => c.code)).toEqual([
      "control_flow_not_evaluated",
    ]);
    expect(qvdInventoryCaveats(INCLUDE).map((c) => c.code)).toEqual([
      "includes_not_expanded",
    ]);
  });

  it("does NOT flag no_statements_recognized (parse failure ≠ indirection)", () => {
    // "LOAD" alone: mentions LOAD, parses no statements → the completeness
    // caveat fires, but the inventory filter must exclude it.
    expect(qvdInventoryCaveats("LOAD")).toEqual([]);
  });
});

describe("deriveQvdInventoryStatus", () => {
  it("auto for scriptless jobs and clean scripts", () => {
    expect(deriveQvdInventoryStatus(null, null).status).toBe("auto");
    expect(deriveQvdInventoryStatus(undefined, null).status).toBe("auto");
    const clean = deriveQvdInventoryStatus(CLEAN, null);
    expect(clean.status).toBe("auto");
    expect(clean.scriptSha256).toBe(hashLoadScript(CLEAN));
    expect(clean.staleConfirmation).toBe(false);
  });

  it("unconfirmed when indirection caveats exist and no confirmation", () => {
    const info = deriveQvdInventoryStatus(DOLLAR, null);
    expect(info.status).toBe("unconfirmed");
    expect(info.caveats.map((c) => c.code)).toEqual(["dollar_expansion_not_evaluated"]);
    expect(info.staleConfirmation).toBe(false);
  });

  it("confirmed only when the stored sha matches the CURRENT script", () => {
    const fresh = deriveQvdInventoryStatus(DOLLAR, {
      scriptSha256: hashLoadScript(DOLLAR),
    });
    expect(fresh.status).toBe("confirmed");
    expect(fresh.staleConfirmation).toBe(false);

    const stale = deriveQvdInventoryStatus(DOLLAR, { scriptSha256: "0".repeat(64) });
    expect(stale.status).toBe("unconfirmed");
    expect(stale.staleConfirmation).toBe(true);
  });

  it("hash comparison is case-insensitive on the stored side", () => {
    const upper = hashLoadScript(DOLLAR).toUpperCase();
    expect(deriveQvdInventoryStatus(DOLLAR, { scriptSha256: upper }).status).toBe(
      "confirmed",
    );
  });
});

describe("describeQvdInventoryCaveats", () => {
  it("composes counts-only prose from the caveats present", () => {
    const text = describeQvdInventoryCaveats(qvdInventoryCaveats(DOLLAR));
    expect(text).toContain("1 variable expansion");
    expect(text).toContain("may be incomplete");
    const multi = describeQvdInventoryCaveats([
      ...qvdInventoryCaveats(DOLLAR),
      ...qvdInventoryCaveats(LOOP),
    ]);
    expect(multi).toContain(" and ");
  });
});

describe("parseManualQvdPath", () => {
  it("accepts paths with directories and bare basenames", () => {
    expect(parseManualQvdPath("lib://Extracts/Sales_2024.qvd")).toEqual({
      ok: true,
      ref: { basename: "Sales_2024.qvd", dirPaths: ["lib://Extracts"] },
    });
    expect(parseManualQvdPath("  CustomerDim.qvd ")).toEqual({
      ok: true,
      ref: { basename: "CustomerDim.qvd", dirPaths: [] },
    });
    expect(parseManualQvdPath("C:\\Data\\Extracts\\f.qvd")).toEqual({
      ok: true,
      ref: { basename: "f.qvd", dirPaths: ["C:\\Data\\Extracts"] },
    });
  });

  it("rejects empties, non-.qvd names, and oversized basenames", () => {
    expect(parseManualQvdPath("")).toMatchObject({ ok: false });
    expect(parseManualQvdPath("notes.txt")).toMatchObject({ ok: false });
    expect(parseManualQvdPath("lib://X/data.csv")).toMatchObject({ ok: false });
    const long = "a".repeat(MAX_INDEXED_BASENAME_LENGTH) + ".qvd";
    expect(parseManualQvdPath(long)).toMatchObject({ ok: false });
  });
});

describe("parseStoredAddedRefs", () => {
  it("parses valid JSON and tolerates garbage without throwing", () => {
    expect(
      parseStoredAddedRefs('[{"basename":"a.qvd","dirPaths":["lib://X"]}]'),
    ).toEqual([{ basename: "a.qvd", dirPaths: ["lib://X"] }]);
    expect(parseStoredAddedRefs("")).toEqual([]);
    expect(parseStoredAddedRefs("{not json")).toEqual([]);
    expect(parseStoredAddedRefs('{"basename":"x"}')).toEqual([]);
    expect(parseStoredAddedRefs('[{"basename":""},{"dirPaths":[1,2]},null]')).toEqual([]);
    expect(parseStoredAddedRefs('[{"basename":"b.qvd","dirPaths":[3,"ok"]}]')).toEqual([
      { basename: "b.qvd", dirPaths: ["ok"] },
    ]);
  });
});
