import { describe, expect, it } from "vitest";
import {
  analyzeCircularReferences,
  analyzeSyntheticKeys,
  buildConservativeAssociationModel,
} from "./scriptAnalyzer";
import {
  LOAD_PARSER_LIMITS,
  parseFieldListDetailed,
  parseLoadStatementsDetailed,
} from "./loadStatementParser";
import { buildExternalQueryContext } from "./powerQueryEmitter";

describe("script analysis hardening", () => {
  it("uses the shared composition decision for preceding-schema automatic concatenation", () => {
    const script = `
      A: LOAD Final FROM [lib://Data/a.csv] (txt, embedded labels);
      B: LOAD K as Final LOAD K FROM [lib://Data/b.csv] (txt, embedded labels);
    `;
    const parsed = parseLoadStatementsDetailed(script);
    const context = buildExternalQueryContext(parsed.statements);
    const decision = context.compositionDecisions.get(parsed.statements[1]);
    expect(decision?.kind).toBe("automatic_concatenate");
    expect(buildConservativeAssociationModel(script).diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "B",
          code: decision?.issueCode,
        }),
      ]),
    );
  });

  it("associates output aliases only across multiline LOAD/FROM and RESIDENT", () => {
    const script = `
      // commas in strings/functions are not fields
      A:
      LOAD
        Date(Floor(CreatedAt)) AS [Business Date],
        If(Code='a,b', 1, 0) AS "Comma, Flag",
        Plain
      FROM [lib://Data/a.qvd] (qvd);
      B:
      LOAD [Business Date], Plain, Other
      RESIDENT Source;
    `;
    const result = analyzeCircularReferences(script);
    expect(result.relationships).toEqual([
      { from: "A", to: "B", key: "Business Date" },
      { from: "A", to: "B", key: "Plain" },
    ]);
    expect(result.relationships.some((r) => /Floor|CreatedAt|If/.test(r.key))).toBe(false);
  });

  it("handles escaped bracket, double-quote, and backtick identifiers", () => {
    const fields = parseFieldListDetailed(
      "[A]]B], \"C\"\"D\", `E``F`, Date(Floor(x)) AS [Day, Key]",
    );
    expect(fields.diagnostics).toEqual([]);
    expect(fields.fields.map((f) => f.alias)).toEqual(["A]B", 'C"D', "E`F", "Day, Key"]);
  });

  it("preserves case-sensitive Qlik fields while deduping exact occurrences", () => {
    const result = analyzeCircularReferences(`
      zed: LOAD [Customer ID], [Customer ID], ZOnly FROM z.qvd;
      Alpha: LOAD "customer id", AOnly FROM a.qvd;
    `);
    expect(result.relationships).toEqual([]);
  });

  it("omits ambiguous fields owned by 3+ tables", () => {
    const result = analyzeCircularReferences(`
      A: LOAD K, AOnly FROM a.qvd;
      B: LOAD K, BOnly FROM b.qvd;
      C: LOAD K, COnly FROM c.qvd;
    `);
    expect(result.relationships).toEqual([]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "ambiguous_multi_table_field", requiresManualReview: true }),
    ]));
  });

  it("fails closed for wildcard, expression without alias, and unbalanced fields", () => {
    const wildcard = analyzeCircularReferences("A: LOAD * FROM a.qvd; B: LOAD * FROM b.qvd;");
    expect(wildcard.relationships).toEqual([]);
    expect(wildcard.diagnostics?.some((d) => d.code === "wildcard_unsupported")).toBe(true);

    const expression = parseFieldListDetailed("Date(Floor(x)), Good");
    expect(expression.fields.map((f) => f.alias)).toEqual(["Good"]);
    expect(expression.diagnostics[0].code).toBe("expression_without_alias");

    const broken = parseFieldListDetailed("If(x, y AS Z");
    expect(broken.fields).toEqual([]);
    expect(broken.diagnostics[0].code).toBe("unbalanced_field_list");
  });

  it("reuses aliases in synthetic-key analysis", () => {
    const result = analyzeSyntheticKeys(`
      A: LOAD Date(Floor(x)) AS DayKey, If(x, 'a,b', c) AS Bucket, AOnly FROM a.qvd;
      B: LOAD DayKey, Bucket, BOnly FROM b.qvd;
    `);
    expect(result.issues[0].sharedFields).toEqual(["Bucket", "DayKey"]);
  });

  it("enforces parser script and depth limits without partial inference", () => {
    const oversized = parseLoadStatementsDetailed("x".repeat(LOAD_PARSER_LIMITS.maxScriptChars + 1));
    expect(oversized.statements).toEqual([]);
    expect(oversized.truncated).toBe(true);
    expect(oversized.diagnostics[0].code).toBe("script_size_limit");

    const deep = parseFieldListDetailed(
      `${"Fn(".repeat(LOAD_PARSER_LIMITS.maxNestingDepth + 1)}x${")".repeat(LOAD_PARSER_LIMITS.maxNestingDepth + 1)} AS X`,
    );
    expect(deep.fields).toEqual([]);
    expect(deep.diagnostics[0].code).toBe("nesting_depth_limit");
  });

  it("bounds recursive preceding-load dispatch without throwing", () => {
    const script = `Deep: ${"LOAD K ".repeat(5_000)}FROM deep.qvd;`;
    const parsed = parseLoadStatementsDetailed(script);
    expect(parsed.statements).toHaveLength(1);
    expect(parsed.statements[0].isParseable).toBe(false);
    expect(parsed.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "parser_dispatch_depth_limit", tableName: "Deep" }),
    ]));
  });

  it("preserves block-comment token separation and exposes LOAD prefixes", () => {
    const separated = parseLoadStatementsDetailed("A: LOAD K/*c*/AS X FROM a.qvd;");
    expect(separated.statements[0].fields.map((field) => field.alias)).toEqual(["X"]);

    const first = parseLoadStatementsDetailed("A: FIRST 10 LOAD K FROM a.qvd;");
    expect(first.statements).toEqual([]);
    expect(first.diagnostics[0].code).toBe("first_load_prefix_unsupported");

    const noConcat = parseLoadStatementsDetailed("A: NOCONCATENATE LOAD K FROM a.qvd;");
    expect(noConcat.statements[0]).toMatchObject({ tableName: "A", noConcatenate: true });

    for (const [target, expected] of [
      ["[Target Table]", "Target Table"],
      ['"Target Table"', "Target Table"],
      ["`Target Table`", "Target Table"],
    ]) {
      const parsed = parseLoadStatementsDetailed(`A: CONCATENATE (${target}) LOAD K FROM a.qvd;`);
      expect(parsed.statements[0]).toMatchObject({ concatenateInto: expected });
    }
  });

  it("analyzes a bounded estate-scale script within a generous regression budget", () => {
    const script = Array.from({ length: 1_000 }, (_, i) =>
      `T${i}: LOAD Unique${i}, Shared${i % 500} FROM [lib://Estate/t${i}.qvd] (qvd);`,
    ).join("\n");
    const started = Date.now();
    const result = analyzeCircularReferences(script);
    expect(result.totalTables).toBe(1_000);
    expect(result.totalRelationships).toBe(500);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("fails closed on lexical errors and keeps REM inside literals", () => {
    for (const malformed of [
      "A: LOAD K FROM a.qvd; /* unterminated",
      "A: LOAD 'unterminated AS K FROM a.qvd;",
      "A: LOAD [unterminated FROM a.qvd;",
      "A: LOAD `unterminated FROM a.qvd;",
      'A: LOAD "unterminated FROM a.qvd;',
    ]) {
      const result = analyzeCircularReferences(malformed);
      expect(result.relationships).toEqual([]);
      expect(result.truncated).toBe(true);
      expect(result.diagnostics?.length).toBeGreaterThan(0);
    }
    const rem = parseLoadStatementsDetailed("A: LOAD 'REM keep; this' AS Note, K FROM a.qvd;");
    expect(rem.statements[0].fields.map((f) => f.alias)).toEqual(["Note", "K"]);
  });

  it("supports quoted labels and ignores source keywords inside fields", () => {
    const result = analyzeCircularReferences(`
      [Table A]: LOAD 'FROM' AS Marker, If(x='RESIDENT', x, y) AS K, AOnly FROM a.qvd;
      "Table B": LOAD K, Marker, BOnly RESIDENT [Source Table];
    `);
    expect(result.relationships).toEqual([
      { from: "Table A", to: "Table B", key: "K" },
      { from: "Table A", to: "Table B", key: "Marker" },
    ]);
  });

  it("omits unsupported loads and surfaces their parse failures", () => {
    const result = analyzeCircularReferences(`
      Map: MAPPING LOAD K, V FROM map.qvd;
      Wide: CROSSTABLE(A, V, 1) LOAD K, X FROM wide.csv (txt);
      A: LOAD K, AOnly FROM a.qvd;
      B: LOAD K, BOnly FROM b.qvd;
    `);
    expect(result.relationships).toEqual([{ from: "A", to: "B", key: "K" }]);
    expect(result.diagnostics?.filter((d) => d.code === "semantic_load_unsupported")).toHaveLength(2);
  });

  it("never leaks MAPPING or CROSSTABLE resident fields into either analyzer", () => {
    const script = `
      Base: LOAD K, V, BaseOnly FROM base.qvd;
      Map: MAPPING LOAD K, V RESIDENT Base;
      Wide: CROSSTABLE(A, V, 1) LOAD K, V RESIDENT Base;
      Other: LOAD K, V, OtherOnly FROM other.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([
      { from: "Base", to: "Other", key: "K" },
      { from: "Base", to: "Other", key: "V" },
    ]);
    expect(circular.relationships.some((edge) => edge.from === "Map" || edge.to === "Map" || edge.from === "Wide" || edge.to === "Wide")).toBe(false);
    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.issues).toHaveLength(1);
    expect(synthetic.issues[0].tables).toEqual(["Base", "Other"]);
  });

  it("never leaks MAPPING INLINE fields into either analyzer", () => {
    const script = `MapA: MAPPING LOAD K, V INLINE [K,V
1,x];
B: LOAD K FROM b.qvd;`;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "semantic_load_unsupported", table: "MapA" }),
    ]));
    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.issues).toEqual([]);
    expect(synthetic.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "semantic_load_unsupported", table: "MapA" }),
    ]));
  });

  it("associates SQL implicit aliases and reviews unaliased computed projections", () => {
    const valid = analyzeCircularReferences(`
      A: SQL SELECT customer_id CustomerKey, SUM(x) Total FROM dbo.A;
      B: LOAD CustomerKey, BOnly FROM b.qvd;
    `);
    expect(valid.relationships).toEqual([{ from: "A", to: "B", key: "CustomerKey" }]);

    const unsupported = analyzeCircularReferences(`
      A: SQL SELECT SUM(x), customer_id CustomerKey FROM dbo.A;
      B: LOAD CustomerKey, BOnly FROM b.qvd;
    `);
    expect(unsupported.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
    expect(unsupported.truncated).toBe(false);
  });

  it("omits ambiguous arithmetic/CASE projections without fabricated graph evidence", () => {
    const script = `
      A: SQL SELECT x + y, z + v, CASE WHEN x = 1 THEN y END FROM dbo.A;
      B: LOAD y, z FROM b.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);
    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.issues).toEqual([]);
    expect(synthetic.diagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);

    const completeCase = analyzeCircularReferences(`
      A: SQL SELECT CASE WHEN x = 1 THEN y END CustomerKey FROM dbo.A;
      B: LOAD CustomerKey, BOnly FROM b.qvd;
    `);
    expect(completeCase.relationships).toEqual([{ from: "A", to: "B", key: "CustomerKey" }]);

    const rest = analyzeCircularReferences(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT SUM(x), x + y, z + v, customer_id CustomerKey
      FROM JSON (wrap on) "root";
      B: LOAD CustomerKey, y, z FROM b.qvd;
    `);
    expect(rest.relationships).toEqual([{ from: "A", to: "B", key: "CustomerKey" }]);
    expect(rest.diagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);
  });

  it("never treats COLLATE operands as implicit aliases in SQL or REST", () => {
    const sql = `
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, AOnly FROM SA;
      B: SQL SELECT Latin1_General_CI_AS, BOnly FROM SB;
    `;
    const circular = analyzeCircularReferences(sql);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
    const synthetic = analyzeSyntheticKeys(sql);
    expect(synthetic.issues).toEqual([]);

    const rest = analyzeCircularReferences(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, customer_id CustomerKey
      FROM JSON (wrap on) "root";
      B: LOAD Latin1_General_CI_AS, CustomerKey, BOnly FROM b.qvd;
    `);
    expect(rest.relationships).toEqual([{ from: "A", to: "B", key: "CustomerKey" }]);
    expect(rest.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
  });

  it("keeps Qlik identities case-sensitive and separately flags Power BI collisions", () => {
    const distinct = analyzeCircularReferences(`
      A: LOAD K, V FROM a.qvd;
      B: LOAD k, V FROM b.qvd;
    `);
    expect(distinct.totalTables).toBe(2);
    expect(distinct.relationships).toEqual([{ from: "A", to: "B", key: "V" }]);
    expect(distinct.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity")).toBe(false);

    const onlyCaseDiffers = analyzeCircularReferences(
      "A: LOAD K FROM a.qvd; B: LOAD k FROM b.qvd;",
    );
    expect(onlyCaseDiffers.totalTables).toBe(2);
    expect(onlyCaseDiffers.relationships).toEqual([]);
    expect(onlyCaseDiffers.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity")).toBe(false);

    const fields = analyzeCircularReferences("A: LOAD K, k FROM a.qvd; B: LOAD K, BOnly FROM b.qvd;");
    expect(fields.relationships).toEqual([]);
    expect(fields.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_column_name_collision", table: "A" }),
    ]));

    const tables = analyzeCircularReferences("A: LOAD K FROM a.qvd; a: LOAD K, LowerOnly FROM b.qvd;");
    expect(tables.relationships).toEqual([]);
    expect(tables.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));

    const autoConcat = analyzeCircularReferences("A: LOAD K FROM a.qvd; a: LOAD K FROM b.qvd;");
    expect(autoConcat.totalTables).toBe(1);
    expect(autoConcat.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "a" }),
    ]));
    expect(autoConcat.diagnostics?.some((item) => item.code === "powerbi_table_name_collision")).toBe(false);

    const retained = analyzeCircularReferences(
      "A: LOAD K FROM a.qvd; a: NOCONCATENATE LOAD K FROM b.qvd;",
    );
    expect(retained.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));

    const target = analyzeCircularReferences("A: LOAD K FROM a.qvd; CONCATENATE (a) LOAD V FROM b.qvd;");
    expect(target.relationships).toEqual([]);
    expect(target.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "concatenate_target_case_mismatch" }),
    ]));
  });

  it("preserves exact Unicode and whitespace identity without fabricated associations", () => {
    const distinct = analyzeCircularReferences(`
      A: LOAD [Ｋ], [ K], [K ], [é], AOnly FROM a.qvd;
      B: LOAD K, [K], [é], BOnly FROM b.qvd;
    `);
    expect(distinct.relationships).toEqual([]);
    expect(distinct.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity") ?? false).toBe(false);
    const schemaIdentity = analyzeCircularReferences(
      "A: LOAD [Ｋ] FROM a.qvd; B: LOAD K FROM b.qvd;",
    );
    expect(schemaIdentity.totalTables).toBe(2);
    expect(schemaIdentity.relationships).toEqual([]);
    expect(schemaIdentity.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity") ?? false).toBe(false);
    expect(analyzeSyntheticKeys(`
      A: LOAD [Ｋ], [ K], [é] FROM a.qvd;
      B: LOAD K, [K ], [é] FROM b.qvd;
    `).issues).toEqual([]);

    const exact = analyzeCircularReferences(`
      A: LOAD [Ｋ], AOnly FROM a.qvd;
      B: LOAD [Ｋ], BOnly FROM b.qvd;
    `);
    expect(exact.relationships).toEqual([{ from: "A", to: "B", key: "Ｋ" }]);

    const exactWhitespace = analyzeCircularReferences(`
      A: LOAD [ K], AOnly FROM a.qvd;
      B: LOAD [ K], BOnly FROM b.qvd;
    `);
    expect(exactWhitespace.relationships).toEqual([{ from: "A", to: "B", key: " K" }]);

    const modelInvalid = analyzeCircularReferences(
      "A: LOAD [Ｋ], K FROM a.qvd; B: LOAD [Ｋ], BOnly FROM b.qvd;",
    );
    expect(modelInvalid.relationships).toEqual([]);
    expect(modelInvalid.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_column_name_collision", table: "A" }),
    ]));

    const tableCollision = analyzeCircularReferences(
      "[Ａ]: LOAD [Ｋ], WideOnly FROM a.qvd; A: LOAD K, AsciiOnly FROM b.qvd;",
    );
    expect(tableCollision.relationships).toEqual([]);
    expect(tableCollision.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));
  });

  it.each(["Ｔ", "é", "é"])(
    "resolves bare Unicode CONCATENATE target %s exactly",
    (target) => {
      const script = `
        ${target}: LOAD K FROM a.qvd;
        CONCATENATE (${target}) LOAD V FROM b.qvd;
        C: LOAD V, COnly FROM c.qvd;
      `;
      const circular = analyzeCircularReferences(script);
      expect(circular.relationships).toHaveLength(1);
      expect(circular.relationships[0].key).toBe("V");
      expect(new Set([circular.relationships[0].from, circular.relationships[0].to])).toEqual(
        new Set([target, "C"]),
      );
      expect(circular.diagnostics).toEqual([]);
      expect(analyzeSyntheticKeys(script).issues).toEqual([]);
    },
  );

  it("surfaces unmatched LOAD-bearing dispatch as review evidence", () => {
    const circular = analyzeCircularReferences("ODD PREFIX LOAD K FROM a.qvd;");
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unparsed_load_bearing_statement" }),
    ]));
  });

  it("keeps URI statements and Unicode keyword-containing fields lexically distinct", () => {
    const script = `
      A: LOAD éFROM, K FROM lib://Files/a.qvd; B: LOAD é, BOnly FROM http://host/b.csv;
      C: LOAD K, COnly FROM https://host/c.csv; // real comment
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([{ from: "A", to: "C", key: "K" }]);
    expect(circular.diagnostics).toEqual([]);
    expect(analyzeSyntheticKeys(script).issues).toEqual([]);
  });

  it("ignores URI keyword text and preserves Unicode SQL/source boundaries", () => {
    const script = `
      A: LOAD éWHERE, K FROM http://host/LOAD/SELECT/a.csv(txt)// real comment
      ;
      B: SQL SELECT K, BOnly FROM dbo.FROM𐐀;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([{ from: "A", to: "B", key: "K" }]);
    expect(circular.relationships.some((edge) => edge.key === "éWHERE")).toBe(false);
    expect(circular.diagnostics).toEqual([]);
    expect(analyzeSyntheticKeys(script).issues).toEqual([]);
  });

  it("excludes empty and multipart SQL bindings with visible diagnostics", () => {
    const script = `
      Good: SQL SELECT K, G FROM dbo.Good;
      Empty: SQL SELECT K, E FROM dbo.[];
      Multipart: SQL SELECT K, M FROM OtherDb.dbo.éFROM;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics.filter((item) => item.code === "sql_source_identifier_unsupported"))
      .toHaveLength(2);
    expect(analyzeSyntheticKeys(script).diagnostics.filter(
      (item) => item.code === "sql_source_identifier_unsupported",
    )).toHaveLength(2);
  });

  it("excludes duplicate exact table-label identities from all association inference", () => {
    const script = `
      A: LOAD K FROM first.qvd;
      A: LOAD V FROM second.qvd;
      C: LOAD V, COnly FROM third.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", table: "A" }),
    ]));
    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.issues).toEqual([]);
    expect(synthetic.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", table: "A" }),
    ]));
  });

  it("lets duplicate-label ambiguity win over the RESIDENT exception", () => {
    const script = `
      First: LOAD SourceK FROM first.qvd;
      Second: LOAD SourceV FROM second.qvd;
      A: LOAD SourceK AS K RESIDENT First;
      A: LOAD SourceV AS V RESIDENT Second;
      C: LOAD K, V FROM c.qvd;
    `;
    const model = buildConservativeAssociationModel(script);
    expect(model.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", table: "A" }),
    ]));
    expect(model.tableNames.has("A")).toBe(false);
    expect(model.tableFields.has("A")).toBe(false);
    expect(model.eligibleStatements.some(({ effectiveTableName }) => effectiveTableName === "A")).toBe(false);
    expect(model.fieldIndex.get("K")?.some(({ tableKey }) => tableKey === "A") ?? false).toBe(false);
    expect(model.fieldIndex.get("V")?.some(({ tableKey }) => tableKey === "A") ?? false).toBe(false);

    const circular = analyzeCircularReferences(script);
    expect(circular.relationships).toEqual([]);
    expect(circular.cycles).toEqual([]);
    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.issues).toEqual([]);
  });

  it("excludes mixed and identical-schema RESIDENT duplicate groups but preserves unique RESIDENT", () => {
    const mixed = buildConservativeAssociationModel(`
      First: LOAD K FROM first.qvd;
      A: LOAD K FROM a.qvd;
      A: LOAD K AS V RESIDENT First;
    `);
    expect(mixed.tableNames.has("A")).toBe(false);

    const identical = buildConservativeAssociationModel(`
      First: LOAD K FROM first.qvd;
      A: LOAD K RESIDENT First;
      A: LOAD K RESIDENT First;
    `);
    expect(identical.tableNames.has("A")).toBe(false);
    expect(identical.diagnostics.some((item) => item.code === "duplicate_table_label")).toBe(true);

    const unique = buildConservativeAssociationModel(`
      First: LOAD K FROM first.qvd;
      A: LOAD K AS AKey RESIDENT First;
    `);
    expect(unique.tableNames.get("A")).toBe("A");
    expect(unique.tableFields.get("A")?.has("AKey")).toBe(true);
  });

  it("suppresses identical-schema tables as automatic concatenation ambiguity", () => {
    const script = `
      A: LOAD K, V FROM a.qvd;
      B: LOAD K, V FROM b.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.totalTables).toBe(1);
    expect(circular.relationships).toEqual([]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "B" }),
    ]));
    expect(analyzeSyntheticKeys(script).issues).toEqual([]);
  });

  it("refreshes automatic-concatenation signatures after a quoted explicit target merge", () => {
    const script = `
      [A T]: LOAD K FROM a.qvd;
      CONCATENATE ([A T]) LOAD V FROM b.qvd;
      C: LOAD K FROM c.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.totalTables).toBe(2);
    expect(circular.relationships).toEqual([{ from: "A T", to: "C", key: "K" }]);
    expect(circular.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity")).toBe(false);

    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.summary.totalTables).toBe(2);
    expect(synthetic.tables.map((table) => table.name).sort()).toEqual(["A T", "C"]);
    expect(synthetic.issues).toEqual([]);
    expect(synthetic.diagnostics?.some((item) => item.code === "automatic_concatenate_ambiguity")).toBe(false);
  });

  it("keeps only the latest schema through multiple explicit concatenations", () => {
    const script = `
      A: LOAD K FROM a.qvd;
      CONCATENATE (A) LOAD V FROM b.qvd;
      CONCATENATE (A) LOAD W FROM c.qvd;
      C: LOAD K FROM d.qvd;
      D: LOAD K, V FROM e.qvd;
      E: LOAD K, V, W FROM f.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.totalTables).toBe(3);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "E" }),
    ]));
    expect(circular.diagnostics?.some((item) =>
      item.code === "automatic_concatenate_ambiguity" && (item.table === "C" || item.table === "D"),
    )).toBe(false);

    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.summary.totalTables).toBe(3);
    expect(synthetic.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "E" }),
    ]));
  });

  it("indexes a NOCONCATENATE table after its target schema changed", () => {
    const script = `
      A: LOAD K FROM a.qvd;
      CONCATENATE (A) LOAD V FROM b.qvd;
      C: NOCONCATENATE LOAD K FROM c.qvd;
      D: LOAD K FROM d.qvd;
    `;
    const circular = analyzeCircularReferences(script);
    expect(circular.totalTables).toBe(2);
    expect(circular.relationships).toEqual([{ from: "A", to: "C", key: "K" }]);
    expect(circular.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "D" }),
    ]));

    const synthetic = analyzeSyntheticKeys(script);
    expect(synthetic.summary.totalTables).toBe(2);
    expect(synthetic.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "D" }),
    ]));
  });

  it("merges explicit CONCATENATE and omits implicit CONCATENATE", () => {
    const explicit = analyzeCircularReferences(`
      A: LOAD K FROM a.qvd;
      Extra: CONCATENATE (A) LOAD X FROM x.qvd;
      B: LOAD X FROM b.qvd;
    `);
    expect(explicit.relationships).toEqual([{ from: "A", to: "B", key: "X" }]);

    const implicit = analyzeCircularReferences(`
      A: LOAD K FROM a.qvd;
      CONCATENATE LOAD X FROM x.qvd;
      B: LOAD X FROM b.qvd;
    `);
    expect(implicit.relationships).toEqual([]);
    expect(implicit.diagnostics?.some((d) => d.code === "implicit_concatenate_ambiguity")).toBe(true);
  });

  it("gates inference when association-changing statements are present", () => {
    const result = analyzeCircularReferences(`
      QUALIFY *;
      A: LOAD K FROM a.qvd;
      UNQUALIFY *;
      B: LOAD K FROM b.qvd;
    `);
    expect(result.relationships).toEqual([]);
    expect(result.totalTables).toBe(0);
    expect(result.diagnostics?.some((d) => d.code === "association_semantics_unsupported")).toBe(true);
  });

  it("keeps distinct parallel-edge cycle evidence", () => {
    const result = analyzeCircularReferences(`
      A: LOAD K1, K2, K3, AOnly FROM a.qvd;
      B: LOAD K1, K2, K3, BOnly FROM b.qvd;
    `);
    expect(result.cycles).toHaveLength(2);
    expect(new Set(result.cycles.map((cycle) => cycle.keys.slice().sort().join(","))).size).toBe(2);
  });

  it("handles a 5000-table connected chain without recursion", () => {
    const script = Array.from({ length: 5_000 }, (_, i) => {
      const fields = [i > 0 ? `K${i - 1}` : `Start`, i < 4_999 ? `K${i}` : "End"];
      return `T${i}: LOAD ${fields.join(",")} FROM t${i}.qvd;`;
    }).join("\n");
    const result = analyzeCircularReferences(script);
    expect(result.totalTables).toBe(5_000);
    expect(result.totalRelationships).toBe(4_999);
    expect(result.cycles).toEqual([]);
  });

  it("handles a 5000-table keyed ring in bounded heap/time", () => {
    const script = Array.from({ length: 5_000 }, (_, i) =>
      `T${i}: LOAD K${(i + 4_999) % 5_000}, K${i} FROM t${i}.qvd;`,
    ).join("\n");
    const started = Date.now();
    const result = analyzeCircularReferences(script);
    expect(result.totalTables).toBe(5_000);
    expect(result.totalRelationships).toBe(5_000);
    expect(result.cycles).toHaveLength(1);
    expect(result.cycles[0].keys).toHaveLength(5_000);
    expect(result.truncated).toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it("bounds synthetic owner fanout and issue output", () => {
    const fanout = analyzeSyntheticKeys(Array.from(
      { length: 101 },
      (_, i) => `T${i}: LOAD A, B, U${i} FROM t${i}.qvd;`,
    ).join("\n"));
    expect(fanout.issues).toEqual([]);
    expect(fanout.truncated).toBe(true);
    expect(fanout.diagnostics?.some((d) => d.code === "synthetic_owner_fanout_limit")).toBe(true);

    const capped = analyzeSyntheticKeys(Array.from(
      { length: 46 },
      (_, i) => `T${i}: LOAD A, B, U${i} FROM t${i}.qvd;`,
    ).join("\n"));
    expect(capped.issues).toHaveLength(1_000);
    expect(capped.truncated).toBe(true);
    expect(capped.diagnostics?.some((d) => d.code === "synthetic_output_limit")).toBe(true);
  });

  it("bounds a 5000-table synthetic fanout probe", () => {
    const script = Array.from(
      { length: 5_000 },
      (_, i) => `T${i}: LOAD SharedA, SharedB, Unique${i} FROM t${i}.qvd;`,
    ).join("\n");
    const started = Date.now();
    const result = analyzeSyntheticKeys(script);
    expect(result.issues).toEqual([]);
    expect(result.truncated).toBe(true);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "synthetic_owner_fanout_limit" }),
    ]));
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);
});