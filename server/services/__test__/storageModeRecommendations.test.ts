import { describe, it, expect } from "vitest";
import {
  recommendStorageModes,
  detectFoldingWarnings,
  storageModeToTomPartitionMode,
  DEFAULT_THRESHOLDS,
} from "../storageModeRecommendations";
import { parseLoadStatements } from "../loadStatementParser";

describe("Task #133 — storage mode recommendations", () => {
  it("recommends import for unknown row counts", () => {
    const stmts = parseLoadStatements(
      `Sales: SQL SELECT OrderId, OrderDate, Amount FROM dbo.Sales;`,
    );
    const out = recommendStorageModes(stmts);
    expect(out[0].recommendedMode).toBe("import");
    expect(out[0].reasonCode).toBe("no_row_count");
  });

  it("recommends import for small row counts", () => {
    const stmts = parseLoadStatements(
      `Sales: SQL SELECT OrderId FROM dbo.Sales;`,
    );
    const out = recommendStorageModes(stmts, { recordCounts: { Sales: 10_000 } });
    expect(out[0].recommendedMode).toBe("import");
    expect(out[0].reasonCode).toBe("row_count_below_import_ceiling");
  });

  it("recommends dual (composite) for mid-band row counts", () => {
    const stmts = parseLoadStatements(
      `Sales: SQL SELECT OrderId FROM dbo.Sales;`,
    );
    const out = recommendStorageModes(stmts, { recordCounts: { Sales: 5_000_000 } });
    expect(out[0].recommendedMode).toBe("dual");
    expect(out[0].reasonCode).toBe("row_count_in_composite_band");
  });

  it("recommends direct_query above the DQ threshold", () => {
    const stmts = parseLoadStatements(
      `Events: SQL SELECT EventId FROM dbo.Events;`,
    );
    const out = recommendStorageModes(stmts, { recordCounts: { Events: 50_000_000 } });
    expect(out[0].recommendedMode).toBe("direct_query");
    expect(out[0].reasonCode).toBe("row_count_above_dq_floor");
  });

  it("never recommends DQ for non-foldable sources", () => {
    const stmts = parseLoadStatements(
      `Events: LOAD * FROM [lib://Files/data.qvd] (qvd);`,
    );
    const out = recommendStorageModes(stmts, { recordCounts: { Events: 100_000_000 } });
    expect(out[0].recommendedMode).toBe("import");
    expect(out[0].reasonCode).toBe("source_not_foldable");
  });

  it("flags Qlik-specific WHERE functions as folding warnings", () => {
    const stmts = parseLoadStatements(
      `Events: SQL SELECT EventId, ts FROM dbo.Events WHERE Peek('LastTs') < ts;`,
    );
    const warnings = detectFoldingWarnings(stmts[0]);
    expect(warnings.some((w) => w.includes("won't fold"))).toBe(true);
  });

  it("respects custom thresholds", () => {
    const stmts = parseLoadStatements(
      `Sales: SQL SELECT OrderId FROM dbo.Sales;`,
    );
    const out = recommendStorageModes(stmts, {
      recordCounts: { Sales: 200_000 },
      thresholds: { importCeiling: 100_000, dqFloor: 500_000 },
    });
    expect(out[0].recommendedMode).toBe("dual");
  });

  it("maps wire enum to TOM partition mode", () => {
    expect(storageModeToTomPartitionMode("import")).toBe("import");
    expect(storageModeToTomPartitionMode("direct_query")).toBe("directQuery");
    expect(storageModeToTomPartitionMode("dual")).toBe("dual");
  });

  it("uses documented default thresholds", () => {
    expect(DEFAULT_THRESHOLDS.importCeiling).toBe(1_000_000);
    expect(DEFAULT_THRESHOLDS.dqFloor).toBe(10_000_000);
  });
});
