import { describe, it, expect } from "vitest";
import {
  emitPowerQueryM,
  createParameterRegistry,
  type QvdMaterializedLookup,
  type QvdRegistryLookup,
} from "./powerQueryEmitter";
import type { ParsedLoadStatement } from "./loadStatementParser";

function makeStmt(filePath: string): ParsedLoadStatement {
  return {
    tableName: "Sales",
    source: { kind: "qvd", filePath, raw: `LOAD * FROM [${filePath}] (qvd);` },
    fields: [],
    selectAll: true,
    isParseable: true,
    rawScript: `Sales:\nLOAD * FROM [${filePath}] (qvd);`,
  } as ParsedLoadStatement;
}

describe("emitPowerQueryM — materialized Parquet fallback (Task #135)", () => {
  it("emits Parquet.Document with fidelity=real and note=qvd_materialized_parquet when materialized hit exists and no registry hit", () => {
    const reg = createParameterRegistry();
    const materializedLookup: QvdMaterializedLookup = (p) =>
      p.toLowerCase().endsWith("sales.qvd")
        ? {
            parquetPath: "/data/sales.parquet",
            sha256: "abcdef0123456789",
            materializedAt: "2026-05-10T00:00:00Z",
          }
        : null;
    const result = emitPowerQueryM(
      makeStmt("lib://Mart/sales.qvd"),
      reg,
      undefined,
      {},
      materializedLookup,
    );
    expect(result.fidelity).toBe("real");
    expect(result.reason).toBe("qvd_materialized_parquet");
    expect(result.m).toContain('Parquet.Document(File.Contents("/data/sales.parquet"))');
    expect(result.m).toContain("sha256=abcdef012345");
  });

  it("registry hit takes priority over materialized parquet", () => {
    const reg = createParameterRegistry();
    const qvdLookup: QvdRegistryLookup = () => ({
      upstreamKind: "sql_server",
      upstreamConfig: {
        server: "EDW",
        database: "Sales",
        schema: "dbo",
        table: "fact_sales",
      },
    });
    const materializedLookup: QvdMaterializedLookup = () => ({
      parquetPath: "/data/sales.parquet",
      sha256: "x",
      materializedAt: "now",
    });
    const result = emitPowerQueryM(
      makeStmt("lib://Mart/sales.qvd"),
      reg,
      qvdLookup,
      {},
      materializedLookup,
    );
    expect(result.fidelity).toBe("real");
    expect(result.reason).toBe("qvd_registry_sql_server");
    expect(result.m).toContain("Sql.Database");
    expect(result.m).not.toContain("Parquet.Document");
  });

  it("falls through to placeholder when neither registry nor materialized lookup yields a hit", () => {
    const reg = createParameterRegistry();
    const result = emitPowerQueryM(makeStmt("lib://Mart/sales.qvd"), reg, undefined, {}, undefined);
    expect(result.fidelity).toBe("placeholder");
    expect(result.reason).toBe("qvd_requires_upstream_conversion");
  });

  it("escapes embedded quotes in the materialized parquet path", () => {
    const reg = createParameterRegistry();
    const materializedLookup: QvdMaterializedLookup = () => ({
      parquetPath: '/data/sales".parquet',
      sha256: "h",
      materializedAt: "t",
    });
    const result = emitPowerQueryM(
      makeStmt("lib://Mart/sales.qvd"),
      reg,
      undefined,
      {},
      materializedLookup,
    );
    expect(result.m).toContain('"/data/sales""\.parquet"'.replace(/\\/g, ""));
  });
});
