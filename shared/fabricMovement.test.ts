/**
 * Task #469 — movement support verdicts + definition/bundle builders.
 * The honesty properties under test: no fabricated connector claims for
 * unknown kinds, minimal-only Copy job content, absent landing evidence
 * stays absent, and REST header VALUES can never appear (names only).
 */
import { describe, it, expect } from "vitest";
import {
  movementSupportFor,
  movementDisplayName,
  buildMovementDefinition,
  buildMovementBundle,
  MINIMAL_COPY_JOB_CONTENT,
  ABSENT_LANDING_FACTS,
  type MovementLandingFacts,
  untrustedFabricSqlHostReason,
  compareLandedColumns,
  describeColumnCheck,
  countMultipleOf,
  describeCountMultiple,
  describeVerification,
  verificationForExport,
  MOVEMENT_COLUMNS_NOT_CHECKED_LABELS,
  type MovementColumnCheck,
  type MovementVerificationRecord,
} from "./fabricMovement";
import type { QvdRegistryEntry } from "./schema";

function entry(overrides: Partial<QvdRegistryEntry>): QvdRegistryEntry {
  return {
    id: "reg-1",
    filenamePattern: "sales_*.qvd",
    upstreamKind: "sql_server",
    upstreamConfig: {},
    sourceDirPath: null,
    contentSha256: null,
    notes: null,
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastVerification: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as QvdRegistryEntry;
}

describe("movementSupportFor", () => {
  it("marks every doc-verified connector kind supported", () => {
    for (const kind of ["sql_server", "postgres", "mysql", "oracle", "odbc", "parquet", "csv", "rest"]) {
      const v = movementSupportFor(kind, undefined);
      expect(v.status, kind).toBe("supported");
      expect(v.fabricConnector, kind).toBeTruthy();
    }
  });

  it("fabric_warehouse is not_applicable — already in Fabric", () => {
    const v = movementSupportFor("fabric_warehouse", undefined);
    expect(v.status).toBe("not_applicable");
    expect(v.fabricConnector).toBeUndefined();
  });

  it("an unknown kind is honestly unsupported, never guessed", () => {
    const v = movementSupportFor("mainframe_vsam", undefined);
    expect(v.status).toBe("unsupported");
    expect(v.fabricConnector).toBeUndefined();
    expect(v.notes[0]).toContain("mainframe_vsam");
    expect(v.notes[0]).toContain("not verified");
  });

  it("REST verdict names custom headers by NAME only", () => {
    const v = movementSupportFor("rest", {
      url: "https://api.example.org/v2/data",
      headerNames: ["X-Api-Key", ""],
    });
    const headerNote = v.notes.find((n) => n.includes("X-Api-Key"));
    expect(headerNote).toBeTruthy();
    expect(headerNote).toContain("values were never stored");
  });
});

describe("movementDisplayName", () => {
  it("is deterministic per mapping, unique across mappings, and clipped to ~200 chars", () => {
    // Deterministic: a create whose outcome was lost is recovered by
    // finding the item under this exact name (adopt-by-name), so the
    // name must never contain a timestamp or random element.
    expect(movementDisplayName("sales_*.qvd", "abcd1234-eeee")).toBe(
      "VizShift movement — sales_*.qvd [vs-abcd1234]",
    );
    expect(movementDisplayName("sales_*.qvd", "abcd1234-eeee")).toBe(
      movementDisplayName("sales_*.qvd", "abcd1234-ffff"),
    );
    // Unique: same filename pattern on two mappings must not collide, or
    // recovery would adopt the wrong mapping's item.
    expect(movementDisplayName("sales_*.qvd", "abcd1234-eeee")).not.toBe(
      movementDisplayName("sales_*.qvd", "zzzz9999-eeee"),
    );
    const long = movementDisplayName("x".repeat(400), "abcd1234-eeee");
    expect(long.length).toBeLessThanOrEqual(200);
    // The uniqueness suffix survives clipping.
    expect(long.endsWith(" [vs-abcd1234]")).toBe(true);
    expect(long).toContain("…");
  });
});

describe("buildMovementDefinition", () => {
  it("supported mapping gets the minimal documented content and manual binding steps", () => {
    const def = buildMovementDefinition(
      entry({
        upstreamKind: "sql_server",
        upstreamConfig: { server: "corp-sql01.example.org", database: "EDW", schema: "dbo", table: "fact_sales" },
      }),
      null,
    );
    expect(def.support.status).toBe("supported");
    expect(def.fabric).not.toBeNull();
    expect(def.fabric!.copyJobContent).toEqual({ properties: { jobMode: "Batch" }, activities: [] });
    expect(def.fabric!.copyJobContent).toBe(MINIMAL_COPY_JOB_CONTENT);
    expect(def.fabric!.displayName).toBe(movementDisplayName("sales_*.qvd", "reg-1"));
    // The one-time Fabric-UI binding is an explicit step, not an assumption.
    expect(def.fabric!.manualSteps.some((s) => s.includes("bind the source"))).toBe(true);
    expect(def.fabric!.manualSteps.some((s) => s.includes("dbo.fact_sales"))).toBe(true);
    // Landing evidence absent → honest note, no fabricated target.
    expect(def.landing).toEqual(ABSENT_LANDING_FACTS);
    expect(def.fabric!.manualSteps.some((s) => s.includes("no honest naming basis"))).toBe(true);
  });

  it("uses landing facts when the caller matched a landing row", () => {
    const landing: MovementLandingFacts = {
      lakehouseTable: "dbo.fact_sales",
      basis: "source_table",
      note: "Named after the upstream table.",
      columns: [{ name: "SaleId", powerBiType: "Int64" }],
      recordCount: 123,
    };
    const def = buildMovementDefinition(
      entry({ upstreamConfig: { server: "s", database: "d", table: "fact_sales" } }),
      landing,
    );
    expect(def.landing.lakehouseTable).toBe("dbo.fact_sales");
    expect(def.fabric!.manualSteps.some((s) => s.includes("dbo.fact_sales") && s.includes("source_table"))).toBe(true);
  });

  it("unsupported mapping gets fabric: null — no pretend recipe", () => {
    const def = buildMovementDefinition(entry({ upstreamKind: "weird_kind" }), null);
    expect(def.support.status).toBe("unsupported");
    expect(def.fabric).toBeNull();
  });

  it("source identity carries only present fields and REST header names only", () => {
    const def = buildMovementDefinition(
      entry({
        upstreamKind: "rest",
        upstreamConfig: { url: "https://api.example.org/data", method: "GET", headerNames: ["Authorization"] },
      }),
      null,
    );
    expect(def.source.url).toBe("https://api.example.org/data");
    expect(def.source.headerNames).toEqual(["Authorization"]);
    expect(def.source.server).toBeUndefined();
    const json = JSON.stringify(def);
    expect(json).not.toContain("clientSecret");
    expect(json).not.toContain("password");
  });
});

describe("buildMovementBundle", () => {
  it("totals add up and unsupported rows are listed honestly", () => {
    const entries = [
      entry({ id: "a", upstreamKind: "sql_server", upstreamConfig: { server: "s", database: "d", table: "t" } }),
      entry({ id: "b", filenamePattern: "dim_*.qvd", upstreamKind: "fabric_warehouse" }),
      entry({ id: "c", filenamePattern: "old_*.qvd", upstreamKind: "mystery" }),
    ];
    const bundle = buildMovementBundle(entries, new Map(), "2026-08-22T12:00:00Z");
    expect(bundle.totals).toEqual({ mappings: 3, supported: 1, notApplicable: 1, unsupported: 1 });
    expect(bundle.unsupported.map((u) => u.mappingId).sort()).toEqual(["b", "c"]);
    expect(bundle.docBasis.verifiedOn).toBe("2026-08-23");
    expect(bundle.docBasis.pages.length).toBeGreaterThan(0);
    const c = bundle.unsupported.find((u) => u.mappingId === "c")!;
    expect(c.status).toBe("unsupported");
    expect(c.reason).toContain("mystery");
  });
});

describe("untrustedFabricSqlHostReason (SQL endpoint trust boundary)", () => {
  it("trusts only bare hostnames on Microsoft's SQL endpoint domains", () => {
    expect(untrustedFabricSqlHostReason("abc123.datawarehouse.fabric.microsoft.com")).toBeNull();
    expect(untrustedFabricSqlHostReason("X.DATAWAREHOUSE.PBIDEDICATED.WINDOWS.NET")).toBeNull();
  });

  it.each([
    ["", "empty"],
    ["https://evil.example.com/sql", "bare hostname"],
    ["evil.example.com:1433", "bare hostname"],
    ["user@evil.example.com", "bare hostname"],
    ["evil .datawarehouse.fabric.microsoft.com", "whitespace"],
    ["evil.example.com", "not on Microsoft's Fabric SQL endpoint domains"],
    ["evil-datawarehouse.fabric.microsoft.com", "not on Microsoft's"],
    [".datawarehouse.fabric.microsoft.com", "not on Microsoft's"],
    ["x.datawarehouse.fabric.microsoft.com.evil.com", "not on Microsoft's"],
  ])("rejects %j", (host, hint) => {
    expect(untrustedFabricSqlHostReason(host)).toContain(hint);
  });
});

// ─── Task #506 — landed column comparison + append hypothesis ───────────

const EXPECTED_COLS = [
  { name: "ClaimID", powerBiType: "Int64" },
  { name: "Amount", powerBiType: "Decimal" },
  { name: "ServiceDate", powerBiType: "DateTime" },
];

describe("compareLandedColumns", () => {
  it("all header columns present with family-compatible types → match (case-insensitive names)", () => {
    const check = compareLandedColumns(EXPECTED_COLS, [
      { name: "claimid", sqlType: "bigint" },
      { name: "AMOUNT", sqlType: "numeric" },
      { name: "ServiceDate", sqlType: "datetime2" },
    ]);
    expect(check.status).toBe("match");
    expect(check.expectedBasis).toBe("qvd_header");
    expect(check.landedBasis).toBe("information_schema");
    expect(check.expectedColumns).toBe(3);
    expect(check.comparedColumns).toBe(3);
    expect(check.missingColumns).toBeUndefined();
    expect(check.typeMismatches).toBeUndefined();
  });

  it("a missing header column or an out-of-family type → mismatch, with the evidence named", () => {
    const check = compareLandedColumns(EXPECTED_COLS, [
      { name: "ClaimID", sqlType: "varchar" }, // wrong family
      { name: "Amount", sqlType: "decimal" },
      // ServiceDate absent
      { name: "LoadedAt", sqlType: "datetime2" }, // extra
    ]);
    expect(check.status).toBe("mismatch");
    expect(check.missingColumns).toEqual(["ServiceDate"]);
    expect(check.typeMismatches).toEqual([
      {
        name: "ClaimID",
        expectedType: "Int64",
        acceptedSqlTypes: ["bigint", "int", "smallint", "tinyint"],
        landedType: "varchar",
      },
    ]);
    expect(check.extraColumns).toEqual(["LoadedAt"]);
  });

  it("extra landed columns alone do NOT break a match — reported, never judged", () => {
    const check = compareLandedColumns(
      [{ name: "A", powerBiType: "Text" }],
      [
        { name: "A", sqlType: "varchar" },
        { name: "B", sqlType: "int" },
      ],
    );
    expect(check.status).toBe("match");
    expect(check.extraColumns).toEqual(["B"]);
  });

  it("a converted type with no SQL expectation (Duration, unknown) is name-matched only — never guessed either way", () => {
    const check = compareLandedColumns(
      [
        { name: "Elapsed", powerBiType: "Duration" },
        { name: "Mystery", powerBiType: "SomethingNew" },
      ],
      [
        { name: "Elapsed", sqlType: "bigint" },
        { name: "Mystery", sqlType: "varchar" },
      ],
    );
    expect(check.status).toBe("match"); // present by name, nothing PROVEN wrong
    expect(check.notComparable).toEqual([
      { name: "Elapsed", expectedType: "Duration", landedType: "bigint" },
      { name: "Mystery", expectedType: "SomethingNew", landedType: "varchar" },
    ]);
    // …and the sentence never claims compatibility it didn't establish:
    // the match clause scopes the type claim to the columns actually
    // type-checked (0 of 2 here), then discloses the name-only remainder.
    const s = describeColumnCheck(check);
    expect(s).toContain("present on the landed table by name");
    expect(s).toContain("SQL types were confirmed compatible for 0 of 2.");
    expect(s).toContain("name-matched only");
    expect(s).not.toContain("with compatible SQL types");
  });

  it("a mixed check scopes the compatibility claim to the typed subset", () => {
    const s = describeColumnCheck(
      compareLandedColumns(
        [
          { name: "ClaimID", powerBiType: "Int64" },
          { name: "Elapsed", powerBiType: "Duration" },
        ],
        [
          { name: "ClaimID", sqlType: "bigint" },
          { name: "Elapsed", sqlType: "bigint" },
        ],
      ),
    );
    expect(s).toContain("all 2 columns from the converted QVD copy's header are present on the landed table by name");
    expect(s).toContain("SQL types were confirmed compatible for 1 of 2.");
  });

  it("names colliding once normalized (either side) refuse comparison — ambiguity is never resolved by guessing", () => {
    // Expected-side collision: two header names differing only by case.
    const fromExpected = compareLandedColumns(
      [
        { name: "Amount", powerBiType: "Decimal" },
        { name: "AMOUNT", powerBiType: "Decimal" },
      ],
      [{ name: "Amount", sqlType: "decimal" }],
    );
    expect(fromExpected).toEqual({ status: "not_checked", reason: "duplicate_column_names" });

    // Landed-side collision refuses the same way.
    const fromLanded = compareLandedColumns(
      [{ name: "Amount", powerBiType: "Decimal" }],
      [
        { name: "Amount", sqlType: "decimal" },
        { name: "amount ", sqlType: "varchar" },
      ],
    );
    expect(fromLanded).toEqual({ status: "not_checked", reason: "duplicate_column_names" });

    // The sentence names the refusal and, per the not-checked contract,
    // never reads as a pass.
    expect(describeColumnCheck(fromExpected)).toContain("ambiguous");
  });
});

describe("describeColumnCheck", () => {
  it("match sentence states the basis and count", () => {
    const s = describeColumnCheck(compareLandedColumns(EXPECTED_COLS, [
      { name: "ClaimID", sqlType: "int" },
      { name: "Amount", sqlType: "decimal" },
      { name: "ServiceDate", sqlType: "date" },
    ]));
    expect(s).toBe(
      "Columns checked: all 3 columns from the converted QVD copy's header are present on the landed table with compatible SQL types.",
    );
  });

  it("mismatch sentence names missing columns, type evidence, and the next step in Fabric", () => {
    const s = describeColumnCheck(compareLandedColumns(EXPECTED_COLS, [
      { name: "ClaimID", sqlType: "varchar" },
    ]));
    expect(s).toContain("Column differences found");
    expect(s).toContain("Missing from the landed table: Amount, ServiceDate.");
    expect(s).toContain(
      "ClaimID (expected Int64-compatible — bigint/int/smallint/tinyint — landed as varchar)",
    );
    expect(s).toContain("Check the Copy job's destination binding and column mappings in Fabric.");
  });

  it("not_checked renders the named reason label verbatim — never reads as a pass", () => {
    const s = describeColumnCheck({ status: "not_checked", reason: "columns_query_failed" });
    expect(s).toBe(
      `Columns not compared: ${MOVEMENT_COLUMNS_NOT_CHECKED_LABELS.columns_query_failed}`,
    );
    expect(s).not.toContain("compatible");
  });

  it("long name lists are capped, with the overflow counted honestly", () => {
    const many = Array.from({ length: 12 }, (_, i) => `Col${String(i).padStart(2, "0")}`);
    const s = describeColumnCheck(
      compareLandedColumns(many.map((name) => ({ name, powerBiType: "Text" })), []),
    );
    expect(s).toContain("and 4 more");
  });
});

describe("countMultipleOf / describeCountMultiple", () => {
  const rec = (countedRows: number | undefined, expectedRows: number | undefined) =>
    ({ countedRows, expectedRows }) as Pick<MovementVerificationRecord, "countedRows" | "expectedRows">;

  it("detects exact multiples ≥2 only", () => {
    expect(countMultipleOf(rec(246912, 123456))).toBe(2);
    expect(countMultipleOf(rec(370368, 123456))).toBe(3);
    expect(countMultipleOf(rec(123456, 123456))).toBeNull(); // equal → not a multiple finding
    expect(countMultipleOf(rec(246913, 123456))).toBeNull(); // off by one → no hypothesis
    expect(countMultipleOf(rec(61728, 123456))).toBeNull(); // fewer rows than expected
    expect(countMultipleOf(rec(5, 0))).toBeNull(); // zero expected → undefined ratio
    expect(countMultipleOf(rec(undefined, 123456))).toBeNull();
  });

  it("the sentence is a hypothesis, never an observed-fact claim", () => {
    const s = describeCountMultiple(2);
    expect(s).toContain("exactly 2× the expected count");
    expect(s).toContain("consistent with");
    expect(s).toContain("hypothesis, not an observed fact");
    expect(s).toContain("VizShift cannot read the bound write mode");
  });
});

describe("describeVerification with column checks (Task #506)", () => {
  const BASE: MovementVerificationRecord = {
    verdict: "verified",
    jobInstanceId: "ji-1",
    checkedAt: "2026-08-23T14:30:00.000Z",
    destinationTable: "dbo.fact_sales",
    destinationBasis: "landing_suggestion",
    countedRows: 123456,
    expectedRows: 123456,
    expectedBasis: "qvd_header",
  };

  it("verified without a columnCheck keeps the exact pre-#506 sentence", () => {
    expect(describeVerification(BASE)).toBe(
      "Row count verified: dbo.fact_sales held 123456 rows at 2026-08-23T14:30:00.000Z, matching the converted QVD copy's header count. This is a row-count parity check against that converted copy — not a cell-level audit — and the Qlik estate may have refreshed since the copy was made.",
    );
  });

  it("verified + column match appends the columns clause", () => {
    const s = describeVerification({
      ...BASE,
      columnCheck: compareLandedColumns(EXPECTED_COLS, [
        { name: "ClaimID", sqlType: "bigint" },
        { name: "Amount", sqlType: "decimal" },
        { name: "ServiceDate", sqlType: "datetime2" },
      ]),
    });
    expect(s).toContain("Row count verified");
    expect(s).toContain("Columns checked: all 3 columns");
  });

  it("equal counts + column mismatch reads as 'row count matched but columns differ'", () => {
    const s = describeVerification({
      ...BASE,
      verdict: "mismatch",
      columnCheck: compareLandedColumns(EXPECTED_COLS, [{ name: "ClaimID", sqlType: "varchar" }]),
    });
    expect(s).toContain("Row count matched");
    expect(s).toContain("but the landed columns differ");
    expect(s).toContain("Column differences found");
    expect(s).not.toContain("Row-count mismatch");
  });

  it("count mismatch at an exact multiple appends the append hypothesis", () => {
    const s = describeVerification({
      ...BASE,
      verdict: "mismatch",
      countedRows: 246912,
    });
    expect(s).toContain("Row-count mismatch");
    expect(s).toContain("exactly 2× the expected count");
    expect(s).toContain("hypothesis, not an observed fact");
  });

  it("count mismatch NOT at a multiple carries no append hypothesis", () => {
    const s = describeVerification({ ...BASE, verdict: "mismatch", countedRows: 999 });
    expect(s).toContain("Row-count mismatch");
    expect(s).not.toContain("consistent with a Copy job destination");
  });
});

describe("verificationForExport strips admin-only detail at every level", () => {
  it("removes columnCheck.reasonDetail but keeps the structured outcome and note", () => {
    const rec: MovementVerificationRecord = {
      verdict: "verified",
      jobInstanceId: "ji-1",
      checkedAt: "2026-08-23T14:30:00.000Z",
      destinationTable: "dbo.fact_sales",
      destinationBasis: "landing_suggestion",
      countedRows: 123456,
      expectedRows: 123456,
      expectedBasis: "qvd_header",
      columnCheck: {
        status: "not_checked",
        reason: "columns_query_failed",
        reasonDetail: "ELOGIN: Login failed for user 'svc-fabric@corp.example.org'",
      },
    };
    const exported = verificationForExport(rec);
    expect(exported.columnCheck).toEqual({
      status: "not_checked",
      reason: "columns_query_failed",
    });
    expect(JSON.stringify(exported)).not.toContain("svc-fabric");
    expect(exported.note).toContain("Columns not compared");
    // The count's own admin-only field stays stripped too (pre-#506 rule).
    expect("reasonDetail" in exported).toBe(false);
  });
});
