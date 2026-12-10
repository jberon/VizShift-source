import { describe, it, expect } from "vitest";
import {
  buildProducerMap,
  walkLineage,
  walkAllLineages,
  lineageWalkToSuggestions,
  hashWalkResult,
} from "./qvdLineageWalker";

const RAW_SCRIPT = `
LIB CONNECT TO 'EDW';
Stage_Sales:
SQL SELECT OrderId, Amount FROM dbo.fact_sales;
STORE Stage_Sales INTO [lib://Mart/stage_sales.qvd] (qvd);
`;

const MART_SCRIPT = `
Mart_Sales:
LOAD * FROM [lib://Mart/stage_sales.qvd] (qvd);
STORE Mart_Sales INTO [lib://Mart/mart_sales.qvd] (qvd);
`;

const APP_SCRIPT = `
App_Sales:
LOAD * FROM [lib://Mart/mart_sales.qvd] (qvd);
`;

describe("qvdLineageWalker", () => {
  it("buildProducerMap collects every STORE target keyed by lowercase basename", () => {
    const map = buildProducerMap([
      { jobId: "j1", loadScript: RAW_SCRIPT },
      { jobId: "j2", loadScript: MART_SCRIPT },
    ]);
    expect(Array.from(map.keys()).sort()).toEqual([
      "mart_sales.qvd",
      "stage_sales.qvd",
    ]);
    expect(map.get("stage_sales.qvd")?.[0]?.sourceJobId).toBe("j1");
  });

  it("walkLineage follows a 2-hop QVD chain to its SQL leaf", () => {
    const map = buildProducerMap([
      { jobId: "j1", loadScript: RAW_SCRIPT },
      { jobId: "j2", loadScript: MART_SCRIPT },
    ]);
    const r = walkLineage("mart_sales.qvd", map);
    expect(r.terminalReason).toBe("leaf_resolved");
    expect(r.chain).toEqual(["mart_sales.qvd", "stage_sales.qvd"]);
    expect(r.leaf?.kind).toBe("sql_server");
    expect(r.leaf?.sourceTable).toBe("fact_sales");
    expect(r.resolvedFromJobId).toBe("j1");
  });

  it("walkLineage detects cycles", () => {
    const A = `
A:
LOAD * FROM [lib://x/b.qvd] (qvd);
STORE A INTO [lib://x/a.qvd] (qvd);
`;
    const B = `
B:
LOAD * FROM [lib://x/a.qvd] (qvd);
STORE B INTO [lib://x/b.qvd] (qvd);
`;
    const map = buildProducerMap([
      { jobId: "j1", loadScript: A },
      { jobId: "j2", loadScript: B },
    ]);
    const r = walkLineage("a.qvd", map);
    expect(r.terminalReason).toBe("cycle_detected");
    expect(r.leaf).toBeNull();
    expect(r.chain).toContain("a.qvd");
    expect(r.chain).toContain("b.qvd");
  });

  it("walkLineage stops with no_producer when the chain dead-ends at an unmapped QVD", () => {
    const map = buildProducerMap([{ jobId: "j2", loadScript: MART_SCRIPT }]);
    const r = walkLineage("mart_sales.qvd", map);
    expect(r.terminalReason).toBe("no_producer");
    expect(r.chain).toEqual(["mart_sales.qvd", "stage_sales.qvd"]);
    expect(r.leaf).toBeNull();
  });

  it("max_depth_exceeded fires on pathological depth", () => {
    const map = new Map<string, any[]>();
    // synthetic: each QVD points at the next via a fabricated producer
    for (let i = 0; i < 30; i++) {
      const next = `q${i + 1}.qvd`;
      map.set(`q${i}.qvd`, [{
        qvdBasename: `q${i}.qvd`,
        sourceJobId: null,
        sourceLine: null,
        producer: {
          tableName: `T${i}`,
          source: { kind: "qvd", filePath: `lib://x/${next}`, raw: "" },
          fields: [],
          selectAll: true,
          isParseable: true,
          rawScript: "",
        },
      }]);
    }
    const r = walkLineage("q0.qvd", map, { maxDepth: 5 });
    expect(r.terminalReason).toBe("max_depth_exceeded");
    expect(r.chain.length).toBe(5);
  });

  it("lineageWalkToSuggestions emits high-confidence hits for direct leaves and medium for multi-hop", () => {
    const map = buildProducerMap([
      { jobId: "j1", loadScript: RAW_SCRIPT },
      { jobId: "j2", loadScript: MART_SCRIPT },
      { jobId: "j3", loadScript: APP_SCRIPT },
    ]);
    const all = walkAllLineages(map);
    const suggestions = lineageWalkToSuggestions(all);
    const stage = suggestions.find((s) => s.filenamePattern === "stage_sales.qvd");
    const mart = suggestions.find((s) => s.filenamePattern === "mart_sales.qvd");
    expect(stage?.confidence).toBe("high");
    expect(stage?.upstreamKind).toBe("sql_server");
    expect(stage?.upstreamConfig.table).toBe("fact_sales");
    expect(mart?.confidence).toBe("medium");
    expect(mart?.upstreamConfig.table).toBe("fact_sales");
  });

  it("hashWalkResult is deterministic", () => {
    const map = buildProducerMap([
      { jobId: "j1", loadScript: RAW_SCRIPT },
      { jobId: "j2", loadScript: MART_SCRIPT },
    ]);
    const a = walkLineage("mart_sales.qvd", map);
    const b = walkLineage("mart_sales.qvd", map);
    expect(hashWalkResult(a)).toBe(hashWalkResult(b));
  });

  it("buildProducerMap keeps ALL producers per basename (drift-resistant) and sorts deterministically", () => {
    // Two producers for the same basename — one points at fact_sales,
    // the other at fact_sales_v2. Both must be retained.
    const SCRIPT_A = `
A_Sales:
SQL SELECT * FROM dbo.fact_sales;
STORE A_Sales INTO [lib://Mart/sales.qvd] (qvd);
`;
    const SCRIPT_B = `
B_Sales:
SQL SELECT * FROM dbo.fact_sales_v2;
STORE B_Sales INTO [lib://Mart/sales.qvd] (qvd);
`;
    const map = buildProducerMap([
      { jobId: "jB", loadScript: SCRIPT_B },
      { jobId: "jA", loadScript: SCRIPT_A },
    ]);
    const list = map.get("sales.qvd");
    expect(list?.length).toBe(2);
    // Sorted by jobId — jA comes before jB.
    expect(list?.[0]?.sourceJobId).toBe("jA");
    expect(list?.[1]?.sourceJobId).toBe("jB");
  });

  it("walkAllLineages emits one walk per (basename, producer) and lineageWalkToSuggestions dedupes by signature", () => {
    // Two producers resolving to the SAME upstream → one suggestion.
    const SAME_A = `
A:
SQL SELECT * FROM dbo.fact_sales;
STORE A INTO [lib://Mart/dup.qvd] (qvd);
`;
    const SAME_B = `
B:
SQL SELECT * FROM dbo.fact_sales;
STORE B INTO [lib://Mart/dup.qvd] (qvd);
`;
    const sameMap = buildProducerMap([
      { jobId: "jA", loadScript: SAME_A },
      { jobId: "jB", loadScript: SAME_B },
    ]);
    const sameWalks = walkAllLineages(sameMap);
    expect(sameWalks.length).toBe(2); // one per producer
    const sameSugs = lineageWalkToSuggestions(sameWalks);
    expect(sameSugs.length).toBe(1); // signature-deduped

    // Two producers resolving to DIFFERENT upstreams → both surface.
    const DIFF_A = `
A:
SQL SELECT * FROM dbo.fact_sales;
STORE A INTO [lib://Mart/diff.qvd] (qvd);
`;
    const DIFF_B = `
B:
SQL SELECT * FROM dbo.fact_sales_v2;
STORE B INTO [lib://Mart/diff.qvd] (qvd);
`;
    const diffMap = buildProducerMap([
      { jobId: "jA", loadScript: DIFF_A },
      { jobId: "jB", loadScript: DIFF_B },
    ]);
    const diffWalks = walkAllLineages(diffMap);
    expect(diffWalks.length).toBe(2);
    const diffSugs = lineageWalkToSuggestions(diffWalks);
    expect(diffSugs.length).toBe(2); // not deduped — different signatures
    const tables = diffSugs.map((s) => s.upstreamConfig.table).sort();
    expect(tables).toEqual(["fact_sales", "fact_sales_v2"]);
  });

  it("ignores empty / unparseable scripts without throwing", () => {
    const map = buildProducerMap([
      { jobId: "j0", loadScript: null },
      { jobId: "j1", loadScript: "" },
      { jobId: "j2", loadScript: "ZZZ NOT QLIK ZZZ" },
    ]);
    expect(map.size).toBe(0);
  });
});
