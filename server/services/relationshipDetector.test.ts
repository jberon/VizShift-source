import { describe, it, expect } from "vitest";
import {
  detectRelationships,
  extractExistsKeys,
  relationshipsToIr,
  relationshipsToTomBlock,
} from "./relationshipDetector";

describe("relationshipDetector", () => {
  it("excludes mapping and CROSSTABLE RESIDENT fields from relationships", () => {
    const mapping = detectRelationships(`
      MapA: MAPPING LOAD K, V FROM a.qvd;
      B: LOAD K, BOnly FROM b.qvd;
    `);
    expect(mapping.detected).toEqual([]);
    expect(mapping.counts.requiresManualReview).toBeGreaterThan(0);

    const transform = detectRelationships(`
      Base: LOAD K, V, BaseOnly FROM base.qvd;
      Wide: CROSSTABLE(A, V, 1) LOAD K, V RESIDENT Base;
      B: LOAD K, V, BOnly FROM b.qvd;
    `);
    expect(transform.detected.map((edge) => edge.fromColumn)).toEqual(["K", "V"]);
    expect(transform.detected.every((edge) =>
      new Set([edge.fromTable, edge.toTable]).size === 2 &&
      [edge.fromTable, edge.toTable].includes("Base") &&
      [edge.fromTable, edge.toTable].includes("B"),
    )).toBe(true);
    expect(transform.detected.some((edge) => edge.fromTable === "Wide" || edge.toTable === "Wide")).toBe(false);
  });

  it("excludes MAPPING INLINE and preserves review evidence", () => {
    const result = detectRelationships(`MapA: MAPPING LOAD K, V INLINE [K,V
1,x];
B: LOAD K FROM b.qvd;`);
    expect(result.detected).toEqual([]);
    expect(result.counts.requiresManualReview).toBeGreaterThan(0);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "semantic_load_unsupported", table: "MapA" }),
    ]));
  });

  it("uses SQL implicit aliases and reviews unaliased computed projections", () => {
    const valid = detectRelationships(`
      A: SQL SELECT customer_id CustomerKey FROM dbo.A;
      B: LOAD CustomerKey, BOnly FROM b.qvd;
    `);
    expect(valid.detected).toEqual([
      expect.objectContaining({ fromColumn: "CustomerKey", toColumn: "CustomerKey" }),
    ]);

    const unsupported = detectRelationships(`
      A: SQL SELECT SUM(x), customer_id CustomerKey FROM dbo.A;
      B: LOAD CustomerKey, BOnly FROM b.qvd;
    `);
    expect(unsupported.counts.requiresManualReview).toBeGreaterThan(0);
    expect(unsupported.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
  });

  it("never fabricates edges from arithmetic tails or unaliased CASE END", () => {
    const result = detectRelationships(`
      A: SQL SELECT x + y, z + v, CASE WHEN x = 1 THEN y END FROM dbo.A;
      B: LOAD y, z FROM b.qvd;
    `);
    expect(result.detected).toEqual([]);
    expect(result.counts.requiresManualReview).toBeGreaterThan(0);
    expect(result.diagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);

    const rest = detectRelationships(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT SUM(x), x + y, z + v, customer_id CustomerKey
      FROM JSON (wrap on) "root";
      B: LOAD CustomerKey, y, z FROM b.qvd;
    `);
    expect(rest.detected.map((edge) => edge.fromColumn)).toEqual(["CustomerKey"]);
    expect(rest.diagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);
  });

  it("never fabricates a COLLATE relationship in SQL or REST", () => {
    const sql = detectRelationships(`
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, AOnly FROM SA;
      B: SQL SELECT Latin1_General_CI_AS, BOnly FROM SB;
    `);
    expect(sql.detected).toEqual([]);
    expect(sql.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));

    const rest = detectRelationships(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, customer_id CustomerKey
      FROM JSON (wrap on) "root";
      B: LOAD Latin1_General_CI_AS, CustomerKey, BOnly FROM b.qvd;
    `);
    expect(rest.detected.map((edge) => edge.fromColumn)).toEqual(["CustomerKey"]);
    expect(rest.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
  });

  it("uses exact-case Qlik identities and flags only Power BI collisions", () => {
    const result = detectRelationships(`
      A: LOAD K, V FROM a.qvd;
      B: LOAD k, V FROM b.qvd;
    `);
    expect(result.detected.map((edge) => edge.fromColumn)).toEqual(["V"]);
    const onlyCaseDiffers = detectRelationships("A: LOAD K FROM a.qvd; B: LOAD k FROM b.qvd;");
    expect(onlyCaseDiffers.detected).toEqual([]);
    expect(onlyCaseDiffers.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity") ?? false).toBe(false);

    const collision = detectRelationships("A: LOAD K FROM a.qvd; a: LOAD K, LowerOnly FROM b.qvd;");
    expect(collision.detected).toEqual([]);
    expect(collision.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));

    const autoConcat = detectRelationships("A: LOAD K FROM a.qvd; a: LOAD K FROM b.qvd;");
    expect(autoConcat.detected).toEqual([]);
    expect(autoConcat.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "a" }),
    ]));
    expect(autoConcat.diagnostics?.some((item) => item.code === "powerbi_table_name_collision") ?? false).toBe(false);

    const retained = detectRelationships(
      "A: LOAD K FROM a.qvd; a: NOCONCATENATE LOAD K FROM b.qvd;",
    );
    expect(retained.detected).toEqual([]);
    expect(retained.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));
  });

  it("preserves exact Unicode/whitespace endpoints through IR and TOM adapters", () => {
    const distinct = detectRelationships(`
      A: LOAD [Ｋ], [ K], [K ], [é], AOnly FROM a.qvd;
      B: LOAD K, [K], [é], BOnly FROM b.qvd;
    `);
    expect(distinct.detected).toEqual([]);
    expect(distinct.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity") ?? false).toBe(false);

    const exact = detectRelationships(`
      A: LOAD [Ｋ], AOnly FROM a.qvd;
      B: LOAD [Ｋ], BOnly FROM b.qvd;
    `);
    expect(exact.detected.map((edge) => edge.fromColumn)).toEqual(["Ｋ"]);
    expect(exact.detected.map((edge) => edge.toColumn)).toEqual(["Ｋ"]);
    expect(relationshipsToIr(exact.detected).map((edge) => edge.fromColumn)).toEqual(["Ｋ"]);
    expect(relationshipsToTomBlock(exact.detected).map((edge) => edge.toColumn)).toEqual(["Ｋ"]);
  });

  it.each(["Ｔ", "é", "é"])(
    "detects V through exact bare Unicode CONCATENATE target %s",
    (target) => {
      const result = detectRelationships(`
        ${target}: LOAD K FROM a.qvd;
        CONCATENATE (${target}) LOAD V FROM b.qvd;
        C: LOAD V, COnly FROM c.qvd;
      `);
      expect(result.detected).toHaveLength(1);
      expect(result.detected[0]).toMatchObject({ fromColumn: "V", toColumn: "V" });
      expect(new Set([result.detected[0].fromTable, result.detected[0].toTable])).toEqual(
        new Set([target, "C"]),
      );
      expect(result.diagnostics ?? []).toEqual([]);
    },
  );

  it("requires review for an unmatched LOAD-bearing statement", () => {
    const result = detectRelationships("ODD PREFIX LOAD K FROM a.qvd;");
    expect(result.detected).toEqual([]);
    expect(result.counts.requiresManualReview).toBeGreaterThan(0);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unparsed_load_bearing_statement" }),
    ]));
  });

  it("does not invent Unicode keyword-tail edges across consecutive URI loads", () => {
    const result = detectRelationships(`
      A: LOAD éFROM, K FROM lib://Files/a.qvd; B: LOAD é, BOnly FROM http://host/b.csv;
      C: LOAD K, COnly FROM https://host/c.csv; // real comment
    `);
    expect(result.detected).toHaveLength(1);
    expect(result.detected[0]).toMatchObject({
      fromTable: "A",
      toTable: "C",
      fromColumn: "K",
      toColumn: "K",
    });
    expect(result.detected.some((edge) => edge.fromColumn === "é" || edge.toColumn === "é")).toBe(false);
    expect(result.diagnostics ?? []).toEqual([]);
  });

  it("keeps URI keyword components and Unicode SQL sources out of relationship identity", () => {
    const result = detectRelationships(`
      A: LOAD éWHERE, K FROM http://host/LOAD/SELECT/a.csv(txt)// real comment
      ;
      B: SQL SELECT K, BOnly FROM dbo.[éFROM];
    `);
    expect(result.detected).toEqual([
      expect.objectContaining({ fromTable: "A", toTable: "B", fromColumn: "K", toColumn: "K" }),
    ]);
    expect(result.detected.some((edge) => edge.fromColumn === "éWHERE" || edge.toColumn === "éWHERE")).toBe(false);
    expect(result.diagnostics ?? []).toEqual([]);
  });

  it("does not infer relationships through empty or multipart SQL bindings", () => {
    const result = detectRelationships(`
      Good: SQL SELECT K, G FROM dbo.Good;
      Empty: SQL SELECT K, E FROM dbo.[];
      Multipart: SQL SELECT K, M FROM OtherDb.dbo.éFROM;
    `);
    expect(result.detected).toEqual([]);
    expect(result.diagnostics?.filter(
      (item) => item.code === "sql_source_identifier_unsupported",
    )).toHaveLength(2);
    expect(result.counts.requiresManualReview).toBeGreaterThanOrEqual(2);
  });

  it("does not merge duplicate exact labels or invent edges from their combined fields", () => {
    const result = detectRelationships(`
      A: LOAD K FROM first.qvd;
      A: LOAD V FROM second.qvd;
      C: LOAD V, COnly FROM third.qvd;
    `);
    expect(result.detected).toEqual([]);
    expect(result.flagged).toEqual([]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", table: "A" }),
    ]));
    expect(result.counts.requiresManualReview).toBeGreaterThan(0);
  });

  it("does not admit duplicate RESIDENT labels through source-specific handling", () => {
    const result = detectRelationships(`
      First: LOAD SourceK FROM first.qvd;
      Second: LOAD SourceV FROM second.qvd;
      A: LOAD SourceK AS K RESIDENT First;
      A: LOAD SourceV AS V RESIDENT Second;
      C: LOAD K, V FROM c.qvd;
    `);
    expect(result.detected).toEqual([]);
    expect(result.flagged).toEqual([]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", table: "A" }),
    ]));
  });

  it("uses the returned final segment for unaliased qualified projections", () => {
    const result = detectRelationships(`
      T: SQL SELECT a.K FROM dbo.T AS a;
      C: LOAD K, COnly FROM c.qvd;
    `);
    expect(result.detected.some((edge) =>
      new Set([edge.fromTable, edge.toTable]).size === 2 &&
      [edge.fromTable, edge.toTable].includes("T") &&
      [edge.fromTable, edge.toTable].includes("C") &&
      edge.fromColumn === "K" &&
      edge.toColumn === "K"
    )).toBe(true);
    expect(result.detected.some((edge) => edge.fromColumn === "a.K" || edge.toColumn === "a.K")).toBe(false);
  });

  it("retains exact dotted Qlik fields and physical star-named fields", () => {
    const result = detectRelationships(`
      A: LOAD CURRENT_USER AS UserName, K, a.K, [*] FROM a.qvd;
      B: LOAD K, a.K, [*], BOnly FROM b.qvd;
    `);
    for (const field of ["K", "a.K", "*"]) {
      expect(result.detected.some((edge) =>
        edge.fromColumn === field && edge.toColumn === field
      ), field).toBe(true);
    }
    expect(result.detected.some((edge) =>
      edge.fromColumn === "K" && edge.toColumn === "a.K"
    )).toBe(false);
  });

  it("associates materializable Qlik literal outputs by their emitted aliases", () => {
    const result = detectRelationships(`
      A: LOAD K, 'left' AS Marker FROM a.qvd;
      B: LOAD K2, 'right' AS Marker FROM b.qvd;
    `);
    expect(result.detected.some((edge) =>
      edge.fromColumn === "Marker" && edge.toColumn === "Marker"
    )).toBe(true);
  });

  it("suppresses ordinary identical schemas as automatic concatenation", () => {
    const result = detectRelationships("A: LOAD K, V FROM a.qvd; B: LOAD K, V FROM b.qvd;");
    expect(result.detected).toEqual([]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "B" }),
    ]));
    expect(result.counts.requiresManualReview).toBeGreaterThan(0);
  });

  it("refreshes explicit concat schemas and indexes later NOCONCATENATE tables", () => {
    const quoted = detectRelationships(`
      [A T]: LOAD K FROM a.qvd;
      CONCATENATE ([A T]) LOAD V FROM b.qvd;
      C: LOAD K, COnly FROM c.qvd;
    `);
    expect(quoted.detected).toEqual([
      expect.objectContaining({ fromTable: "A T", toTable: "C", fromColumn: "K" }),
    ]);
    expect(quoted.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity") ?? false).toBe(false);

    const noConcat = detectRelationships(`
      A: LOAD K FROM a.qvd;
      CONCATENATE (A) LOAD V FROM b.qvd;
      C: NOCONCATENATE LOAD K FROM c.qvd;
      D: LOAD K FROM d.qvd;
    `);
    expect(noConcat.detected).toEqual([
      expect.objectContaining({ fromTable: "A", toTable: "C", fromColumn: "K" }),
    ]);
    expect(noConcat.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "D" }),
    ]));
  });

  it("fails closed on QUALIFY and global lexical failures", () => {
    for (const script of [
      "QUALIFY *; A: LOAD K, AOnly FROM a.qvd; B: LOAD K, BOnly FROM b.qvd;",
      "A: LOAD K FROM a.qvd; /* unterminated",
    ]) {
      const result = detectRelationships(script);
      expect(result.detected).toEqual([]);
      expect(result.counts.requiresManualReview).toBeGreaterThan(0);
      expect(result.diagnostics?.length).toBeGreaterThan(0);
    }
  });

  it("uses nested output aliases and deterministically flags three owners", () => {
    const script = `
      A: LOAD Date(Floor(SourceDate)) AS DayKey, AOnly FROM a.qvd;
      B: LOAD DayKey, BOnly FROM b.qvd;
      C: LOAD DayKey, COnly FROM c.qvd;
    `;
    const first = detectRelationships(script);
    expect(first.detected).toEqual([]);
    expect(first.flagged).toEqual([
      expect.objectContaining({ field: "DayKey", tables: ["A", "B", "C"] }),
    ]);
    expect(detectRelationships(script)).toEqual(first);
    expect(detectRelationships(script, { emittedTables: ["A", "B"] }).flagged).toEqual(first.flagged);
  });
  it("returns empty result for empty/missing script", () => {
    expect(detectRelationships(undefined)).toEqual({
      detected: [], flagged: [], counts: { detected: 0, flagged: 0, requiresManualReview: 0 },
    });
    expect(detectRelationships("")).toEqual({
      detected: [], flagged: [], counts: { detected: 0, flagged: 0, requiresManualReview: 0 },
    });
    expect(detectRelationships("   \n\n  ")).toEqual({
      detected: [], flagged: [], counts: { detected: 0, flagged: 0, requiresManualReview: 0 },
    });
  });

  it("returns empty when only one table is parsed", () => {
    const script = `Sales:\nLOAD CustomerID, Amount FROM [lib://Data/Sales.qvd] (qvd);`;
    const result = detectRelationships(script);
    expect(result.detected).toEqual([]);
  });

  it("detects identical-name relationship between two tables (medium confidence)", () => {
    const script = `
Customers:
LOAD CustName, Region FROM [lib://Data/Customers.qvd] (qvd);
Sales:
LOAD CustName, Amount FROM [lib://Data/Sales.qvd] (qvd);
`;
    const r = detectRelationships(script);
    expect(r.detected).toHaveLength(1);
    expect(r.detected[0]).toMatchObject({
      fromColumn: "CustName",
      toColumn: "CustName",
      confidence: "medium",
      rule: "identical_field_name",
      cardinality: "manyToOne",
      crossFilter: "single",
      isActive: true,
    });
  });

  it("upgrades to high confidence on *_ID key naming convention", () => {
    const script = `
Customers:
LOAD Customer_ID, Name FROM [lib://Data/Customers.qvd] (qvd);
Sales:
LOAD Customer_ID, Amount FROM [lib://Data/Sales.qvd] (qvd);
`;
    const r = detectRelationships(script);
    expect(r.detected[0].confidence).toBe("high");
    expect(r.detected[0].rule).toBe("key_naming_convention");
    // Customers (matches stem "CUSTOMER") is the "one" side → toTable.
    expect(r.detected[0].toTable).toBe("Customers");
    expect(r.detected[0].fromTable).toBe("Sales");
  });

  it("does NOT treat bare 'ID'/'KEY' suffix as a key (Paid, Basket are not keys)", () => {
    const script = `
A:\nLOAD Paid, X FROM A.qvd;
B:\nLOAD Paid, Y FROM B.qvd;
`;
    const r = detectRelationships(script);
    expect(r.detected).toHaveLength(1);
    // No key-naming bonus → medium confidence, identical-name rule.
    expect(r.detected[0].confidence).toBe("medium");
    expect(r.detected[0].rule).toBe("identical_field_name");
  });

  it("recognizes Key_* prefix and *_Key suffix", () => {
    const script1 = `A:\nLOAD Key_Region, X FROM A.qvd;\nB:\nLOAD Key_Region, Y FROM B.qvd;`;
    expect(detectRelationships(script1).detected[0].confidence).toBe("high");
    const script2 = `A:\nLOAD Region_Key, X FROM A.qvd;\nB:\nLOAD Region_Key, Y FROM B.qvd;`;
    expect(detectRelationships(script2).detected[0].confidence).toBe("high");
  });

  it("upgrades confidence and switches rule when WHERE EXISTS references the field", () => {
    const script = `
Customers:
LOAD CustomerNum, Name FROM [lib://Data/Customers.qvd] (qvd);
Sales:
LOAD CustomerNum, Amount FROM [lib://Data/Sales.qvd] (qvd) WHERE EXISTS(CustomerNum);
`;
    const r = detectRelationships(script);
    expect(r.detected[0].confidence).toBe("high");
    expect(r.detected[0].rule).toBe("where_exists_join");
    expect(r.detected[0].notes).toMatch(/EXISTS/);
  });

  it("flags ambiguous fields shared by 3+ tables and emits no relationship for them", () => {
    const script = `
A:\nLOAD Year, X FROM A.qvd;
B:\nLOAD Year, Y FROM B.qvd;
C:\nLOAD Year, Z FROM C.qvd;
`;
    const r = detectRelationships(script);
    expect(r.detected).toHaveLength(0);
    expect(r.flagged).toHaveLength(1);
    expect(r.flagged[0]).toMatchObject({ field: "Year", tables: expect.arrayContaining(["A", "B", "C"]) });
    expect(r.counts).toEqual({ detected: 0, flagged: 1, requiresManualReview: 1 });
    expect(r.flagged[0].requiresManualReview).toBe(true);
  });

  it("filters by emittedTables when supplied", () => {
    const script = `
A:\nLOAD K_ID, AOnly FROM A.qvd;
B:\nLOAD K_ID, BOnly FROM B.qvd;
`;
    const all = detectRelationships(script);
    expect(all.detected).toHaveLength(1);
    const filtered = detectRelationships(script, { emittedTables: ["A"] });
    expect(filtered.detected).toHaveLength(0);
    const both = detectRelationships(script, { emittedTables: ["A", "B"] });
    expect(both.detected).toHaveLength(1);
  });

  it("produces deterministic ordering across runs", () => {
    const script = `
Z:\nLOAD K_ID, Q FROM Z.qvd;
A:\nLOAD K_ID, P FROM A.qvd;
M:\nLOAD K_ID FROM M.qvd;
`;
    // 3 tables share K_ID → flagged, not detected.
    const r1 = detectRelationships(script);
    const r2 = detectRelationships(script);
    expect(r1).toEqual(r2);
  });

  it("extractExistsKeys parses bracketed and bare field references", () => {
    const keys = extractExistsKeys("WHERE EXISTS(Customer_ID, X) AND EXISTS([Region_ID])");
    expect(keys.has("Customer_ID")).toBe(true);
    expect(keys.has("Region_ID")).toBe(true);
  });

  it("relationshipsToTomBlock emits canonical TOM shape", () => {
    const block = relationshipsToTomBlock([
      {
        fromTable: "Sales", fromColumn: "Customer_ID",
        toTable: "Customers", toColumn: "Customer_ID",
        cardinality: "manyToOne", crossFilter: "single", isActive: true,
        confidence: "high", rule: "key_naming_convention",
      },
    ]);
    expect(block).toHaveLength(1);
    expect(block[0]).toMatchObject({
      fromTable: "Sales", fromColumn: "Customer_ID",
      toTable: "Customers", toColumn: "Customer_ID",
      fromCardinality: "many", toCardinality: "one",
      crossFilteringBehavior: "oneDirection", isActive: true,
    });
    expect(block[0].name).toMatch(/^rel_0_Sales_Customer_ID_Customers$/);
  });

  it("demotes identical-name relationship to low confidence when lineage diverges", () => {
    // Sales is a SQL Server extract; LegacyDump is an inline literal.
    // The shared "Status" column is almost certainly an accidental
    // collision — analyst should verify before wiring it up.
    const script = `
LIB CONNECT TO 'sqlsrv';
Sales:
SQL SELECT Status, Amount FROM dbo.Sales;
LegacyDump:
LOAD Status, Note FROM [lib://Files/legacy.csv] (txt, embedded labels);
`;
    const r = detectRelationships(script);
    expect(r.detected).toHaveLength(1);
    expect(r.detected[0].confidence).toBe("low");
    expect(r.detected[0].rule).toBe("identical_field_name_no_lineage");
    expect(r.detected[0].notes).toMatch(/No shared upstream lineage/);
  });

  it("keeps medium confidence when both tables share upstream lineage (same connection)", () => {
    const script = `
LIB CONNECT TO 'sqlsrv';
Customers:
SQL SELECT Region, Name FROM dbo.Customers;
Sales:
SQL SELECT Region, Amount FROM dbo.Sales;
`;
    const r = detectRelationships(script);
    expect(r.detected).toHaveLength(1);
    expect(r.detected[0].confidence).toBe("medium");
    expect(r.detected[0].rule).toBe("identical_field_name");
    expect(r.detected[0].notes).toMatch(/share upstream lineage/);
  });

  it("does NOT demote high-confidence key matches even when lineage diverges", () => {
    // Customer_ID is a key naming convention → high confidence stays
    // even though one table is SQL and the other is inline.
    const script = `
LIB CONNECT TO 'sqlsrv';
Customers:
SQL SELECT Customer_ID, Name FROM dbo.Customers;
LegacyAdjustments:
LOAD Customer_ID, Adj FROM [lib://Files/legacy.csv] (txt, embedded labels);
`;
    const r = detectRelationships(script);
    expect(r.detected[0].confidence).toBe("high");
    expect(r.detected[0].rule).toBe("key_naming_convention");
  });

  it("relationshipsToTomBlock honors crossFilter='both' and oneToMany cardinality", () => {
    const block = relationshipsToTomBlock([
      {
        fromTable: "A", fromColumn: "K", toTable: "B", toColumn: "K",
        cardinality: "oneToMany", crossFilter: "both", isActive: false,
        confidence: "medium", rule: "identical_field_name",
      },
    ]);
    expect(block[0].fromCardinality).toBe("one");
    expect(block[0].toCardinality).toBe("many");
    expect(block[0].crossFilteringBehavior).toBe("bothDirections");
    expect(block[0].isActive).toBe(false);
  });
});
