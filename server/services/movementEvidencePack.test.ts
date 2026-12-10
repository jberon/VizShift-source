/**
 * Task #493 — honesty tests for the compliance evidence pack. The
 * builder and both renderers are pure, so every claim boundary is
 * asserted directly on the artifact bytes:
 *  - zero movement renders as the explicit "nothing moved" statement;
 *  - duration exists ONLY when Microsoft reported both timestamps;
 *  - raw failure text / verification reasonDetail never enter the pack;
 *  - the pattern-check limits note rides every rendering;
 *  - CSV cells are formula-injection guarded; PDF is well-formed and
 *    paginates.
 */
import { describe, it, expect } from "vitest";
import {
  buildMovementEvidencePack,
  renderMovementEvidenceCsv,
  renderMovementEvidencePdf,
  MOVEMENT_EVIDENCE_FAILURE_NOTE,
  MOVEMENT_EVIDENCE_ZERO_NOTE,
  type MovementEvidenceMappingInput,
  type MovementEvidencePackInput,
} from "./movementEvidencePack";
import {
  MOVEMENT_PHI_LIMITS_NOTE,
  type MovementPhiGateInfo,
  type MovementPhiPolicy,
} from "@shared/fabricMovement";

const POLICY: MovementPhiPolicy = { mode: "warn_and_acknowledge", ackMinRole: "admin" };

function gate(
  status: "clear" | "flagged",
  acked = false,
): MovementPhiGateInfo {
  const signature = "ab".repeat(32);
  return {
    gate: status === "clear" ? "allow" : acked ? "allow" : "require_ack",
    mode: "warn_and_acknowledge",
    classification: {
      status,
      triggers:
        status === "flagged"
          ? [
              {
                surface: "field_names",
                class: "phi_indicative_field_name",
                classLabel: "PHI-indicative field name",
                count: 2,
              },
            ]
          : [],
      signature,
      evaluatedAt: "2026-08-23T10:00:00Z",
      surfaces: [
        { surface: "field_names", surfaceLabel: "Field names", examined: true },
        {
          surface: "load_script",
          surfaceLabel: "Load script",
          examined: false,
          note: "No producer load script is stored for this source — script text was not examined.",
        },
        { surface: "source_metadata", surfaceLabel: "Source metadata", examined: true },
      ],
    },
    acknowledgment: acked
      ? {
          signature,
          acknowledgedBy: "root",
          acknowledgedAt: "2026-08-23T11:00:00Z",
          note: "Approved by compliance.",
          current: true,
        }
      : null,
    limitsNote: MOVEMENT_PHI_LIMITS_NOTE,
  };
}

function mapping(
  overrides: Partial<MovementEvidenceMappingInput> = {},
): MovementEvidenceMappingInput {
  return {
    mappingId: "reg-1",
    filenamePattern: "sales_*.qvd",
    kindLabel: "SQL Server",
    supportStatus: "supported",
    landingTable: "fact_sales",
    gate: gate("clear"),
    item: null,
    auditRefs: [],
    ...overrides,
  };
}

function input(
  mappings: MovementEvidenceMappingInput[],
  overrides: Partial<MovementEvidencePackInput> = {},
): MovementEvidencePackInput {
  return {
    generatedAt: "2026-08-23T12:00:00Z",
    generatedBy: "root",
    scopePattern: null,
    policy: POLICY,
    config: { workspaceId: "ws-1", enabled: true },
    auditRowsScanned: 42,
    auditScanCap: 2000,
    mappings,
    ...overrides,
  };
}

describe("buildMovementEvidencePack", () => {
  it("zero movement → the explicit nothing-moved statement, not an error", () => {
    const pack = buildMovementEvidencePack(input([mapping()]));
    expect(pack.zeroMovementNote).toBe(MOVEMENT_EVIDENCE_ZERO_NOTE);
    expect(pack.totals.runsRecorded).toBe(0);
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).toContain("Nothing has moved via VizShift");
    const pdf = renderMovementEvidencePdf(pack).toString("latin1");
    expect(pdf).toContain("Nothing has moved via VizShift");
  });

  it("Task #500 — landing freshness rides the pack, totals, CSV, and PDF verbatim", () => {
    const staleNote =
      "Stale — a converted copy of the source carries timestamp 2026-08-21 06:00:00, later than the verified arrival at 2026-08-20T12:00:00.000Z. The landed data predates the source's latest recorded state; re-run the move.";
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          // Freshness only exists for a completed run, and a run implies
          // an item — the fixture mirrors that reality.
          item: {
            itemId: "item-1",
            displayName: "VizShift sales",
            createdAt: "2026-08-20T09:00:00Z",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-1",
              status: "Completed",
              startedAt: "2026-08-20T11:50:00Z",
            },
          },
          freshness: {
            verdict: "stale",
            staleBasis: "source_newer",
            lastVerifiedAt: "2026-08-20T12:00:00.000Z",
            sourceCopyTimestamp: "2026-08-21 06:00:00",
            note: staleNote,
          },
        }),
        mapping({ mappingId: "reg-2", filenamePattern: "b_*.qvd", freshness: null }),
      ]),
    );
    expect(pack.mappings[0].freshness).toMatchObject({
      verdict: "stale",
      staleBasis: "source_newer",
    });
    expect(pack.mappings[1].freshness).toBeNull();
    expect(pack.totals.staleLandings).toBe(1);

    const csv = renderMovementEvidenceCsv(pack);
    const header = csv.split("\n").find((l) => l.startsWith("mapping_id"));
    expect(header).toContain("landing_freshness");
    expect(header).toContain("freshness_note");
    expect(csv).toContain("later than the verified arrival");

    const pdf = renderMovementEvidencePdf(pack).toString("latin1");
    expect(pdf).toContain("Landing freshness:");
    expect(pdf).toContain("1 landing with stale-source evidence");
  });

  it("Task #500 — no freshness input → no stale count and empty CSV cells, never a fabricated verdict", () => {
    const pack = buildMovementEvidencePack(input([mapping()]));
    expect(pack.mappings[0].freshness).toBeNull();
    expect(pack.totals.staleLandings).toBe(0);
    const pdf = renderMovementEvidencePdf(pack).toString("latin1");
    expect(pdf).not.toContain("stale-source evidence");
  });

  it("a recorded run clears the zero note and counts honestly", () => {
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "item-1",
            displayName: "VizShift sales",
            createdAt: "2026-08-23T09:00:00Z",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-1",
              status: "Completed",
              startedAt: "2026-08-23T09:05:00Z",
              startTimeUtc: "2026-08-23T09:05:10Z",
              endTimeUtc: "2026-08-23T09:09:10Z",
            },
          },
        }),
      ]),
    );
    expect(pack.zeroMovementNote).toBeNull();
    expect(pack.totals.runsRecorded).toBe(1);
    expect(pack.totals.completedRuns).toBe(1);
  });

  it("duration comes ONLY from Microsoft's two timestamps", () => {
    const withBoth = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-1",
              status: "Completed",
              startedAt: "2026-08-23T09:05:00Z",
              startTimeUtc: "2026-08-23T09:05:10Z",
              endTimeUtc: "2026-08-23T09:09:10Z",
            },
          },
        }),
      ]),
    );
    expect(withBoth.mappings[0].item?.lastRun?.durationText).toBeTruthy();

    const missingEnd = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-2",
              status: "InProgress",
              startedAt: "2026-08-23T09:05:00Z",
              startTimeUtc: "2026-08-23T09:05:10Z",
            },
          },
        }),
      ]),
    );
    expect(missingEnd.mappings[0].item?.lastRun?.durationText).toBeNull();
    // The renderer shows the em-dash placeholder, never a local estimate.
    expect(renderMovementEvidenceCsv(missingEnd)).not.toContain("NaN");
  });

  it("a Failed run carries the constant sanitized sentence — never raw provider text", () => {
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-3",
              status: "Failed",
              startedAt: "2026-08-23T09:05:00Z",
            },
          },
        }),
      ]),
    );
    const run = pack.mappings[0].item?.lastRun;
    expect(run?.failureNote).toBe(MOVEMENT_EVIDENCE_FAILURE_NOTE);
    expect(renderMovementEvidenceCsv(pack)).toContain(
      "excluded from this pack",
    );
  });

  it("columnCheck.reasonDetail (Task #506) is stripped the same way, while the column sentence rides the note", () => {
    const RAW = "RAW-COLUMN-DETAIL-Login failed for user 'svc_y'";
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-6",
              status: "Completed",
              startedAt: "2026-08-23T09:05:00Z",
            },
            verification: {
              verdict: "verified",
              jobInstanceId: "ji-6",
              checkedAt: "2026-08-23T09:20:00Z",
              destinationTable: "dbo.fact_sales",
              destinationBasis: "landing_suggestion",
              countedRows: 10,
              expectedRows: 10,
              expectedBasis: "qvd_header",
              columnCheck: {
                status: "not_checked",
                reason: "columns_query_failed",
                reasonDetail: RAW,
              },
            } as never,
          },
        }),
      ]),
    );
    expect(JSON.stringify(pack)).not.toContain("RAW-COLUMN-DETAIL");
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).not.toContain("RAW-COLUMN-DETAIL");
    // The honest not-checked sentence DOES ride the note into the pack.
    expect(csv).toContain("Columns not compared");
    expect(renderMovementEvidencePdf(pack).toString("latin1")).not.toContain("RAW-COLUMN-DETAIL");
  });

  it("a column mismatch's evidence sentence rides the note into CSV and PDF", () => {
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-7",
              status: "Completed",
              startedAt: "2026-08-23T09:05:00Z",
            },
            verification: {
              verdict: "mismatch",
              jobInstanceId: "ji-7",
              checkedAt: "2026-08-23T09:20:00Z",
              destinationTable: "dbo.fact_sales",
              destinationBasis: "landing_suggestion",
              countedRows: 20,
              expectedRows: 10,
              expectedBasis: "qvd_header",
              columnCheck: {
                status: "mismatch",
                expectedBasis: "qvd_header",
                landedBasis: "information_schema",
                expectedColumns: 1,
                comparedColumns: 0,
                missingColumns: ["ClaimID"],
              },
            } as never,
          },
        }),
      ]),
    );
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).toContain("Missing from the landed table: ClaimID.");
    // 20 = 2 × 10 → the append HYPOTHESIS rides along, worded as one.
    expect(csv).toContain("hypothesis, not an observed fact");
  });

  it("verification reasonDetail (raw driver text) never reaches any output byte", () => {
    const RAW = "RAW-DRIVER-DETAIL-Login failed for user 'svc_x'";
    const pack = buildMovementEvidencePack(
      input([
        mapping({
          item: {
            itemId: "i",
            displayName: "d",
            createdAt: "t",
            sourceBinding: "unknown",
            lastRun: {
              jobInstanceId: "ji-4",
              status: "Completed",
              startedAt: "2026-08-23T09:05:00Z",
            },
            verification: {
              verdict: "unverifiable",
              jobInstanceId: "ji-4",
              checkedAt: "2026-08-23T09:20:00Z",
              reason: "signin_failed",
              reasonDetail: RAW,
            } as never,
          },
        }),
      ]),
    );
    expect(JSON.stringify(pack)).not.toContain("RAW-DRIVER-DETAIL");
    expect(renderMovementEvidenceCsv(pack)).not.toContain("RAW-DRIVER-DETAIL");
    expect(renderMovementEvidencePdf(pack).toString("latin1")).not.toContain(
      "RAW-DRIVER-DETAIL",
    );
  });

  it("acknowledgments appear with who and when; the limits note rides every rendering", () => {
    const pack = buildMovementEvidencePack(
      input([mapping({ gate: gate("flagged", true) })]),
    );
    expect(pack.totals.flagged).toBe(1);
    expect(pack.totals.acknowledgedCurrent).toBe(1);
    expect(pack.limitsNote).toBe(MOVEMENT_PHI_LIMITS_NOTE);
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).toContain("root");
    expect(csv).toContain("does not read or sample the data content");
    const pdf = renderMovementEvidencePdf(pack).toString("latin1");
    expect(pdf).toContain("does not read or sample the data content");
  });

  it("unexamined surfaces are disclosed in the pack", () => {
    const pack = buildMovementEvidencePack(input([mapping({ gate: gate("flagged") })]));
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).toContain("script text was not examined");
  });
});

describe("renderMovementEvidenceCsv", () => {
  it("guards formula injection on cells starting with = + - @", () => {
    const pack = buildMovementEvidencePack(
      input([mapping({ filenamePattern: "=cmd|' /C calc'!A0" })]),
    );
    const csv = renderMovementEvidenceCsv(pack);
    expect(csv).toContain("'=cmd");
    expect(csv).not.toMatch(/(^|,)"?=cmd/m);
  });
});

describe("renderMovementEvidencePdf", () => {
  it("emits a well-formed multi-page PDF for a large estate", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      mapping({ mappingId: `reg-${i}`, filenamePattern: `pat_${i}_*.qvd` }),
    );
    const buf = renderMovementEvidencePdf(buildMovementEvidencePack(input(many)));
    const text = buf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("%%EOF");
    const pageCount = (text.match(/\/Type \/Page(?!s)/g) ?? []).length;
    expect(pageCount).toBeGreaterThan(1);
  });
});
