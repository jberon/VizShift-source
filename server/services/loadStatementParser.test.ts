import { describe, it, expect } from "vitest";
import {
  parseLoadStatements,
  parseLoadStatementsDetailed,
  parseFieldList,
  splitStatements,
} from "./loadStatementParser";

describe("detailed association parsing", () => {
  it("parses complete Unicode qualified SQL sources without truncation or substitution", () => {
    const sources = ["dbo.FROMé", "dbo.FROM𐐀", "dbo.FROḾ", "dbo.éFROM", "dbo.[éFROM]"];
    for (const source of sources) {
      const parsed = parseLoadStatementsDetailed(`Label: SQL SELECT K FROM ${source};`);
      expect(parsed.diagnostics, source).toEqual([]);
      expect(parsed.statements[0].source.schema, source).toBe("dbo");
      expect(parsed.statements[0].source.sourceTable, source).toBe(source.endsWith("[éFROM]") ? "éFROM" : source.slice(4));
      expect(parsed.statements[0].isParseable, source).toBe(true);
    }

    const unresolved = parseLoadStatementsDetailed("DifferentLabel: SQL SELECT K FROM dbo..éFROM;");
    expect(unresolved.statements[0]).toMatchObject({
      tableName: "DifferentLabel",
      isParseable: false,
      source: { kind: "unknown" },
    });
    expect(unresolved.statements[0].source.sourceTable).toBeUndefined();
    expect(unresolved.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "sql_source_identifier_unsupported" }),
    ]));
  });

  it("rejects empty, multipart, and partial SQL source and JOIN identifiers", () => {
    const badSources = [
      "dbo.[]",
      'dbo.""',
      "[].Table",
      "OtherDb.dbo.éFROM",
      "Server.OtherDb.dbo.Table",
      "dbo.",
    ];
    for (const source of badSources) {
      const parsed = parseLoadStatementsDetailed(`Label: SQL SELECT K FROM ${source};`);
      expect(parsed.statements[0].isParseable, source).toBe(false);
      expect(parsed.statements[0].source.sourceTable, source).toBeUndefined();
      expect(parsed.diagnostics, source).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "sql_source_identifier_unsupported" }),
      ]));
    }

    const badAliases = [
      "dbo.Table AS []",
      'dbo.Table AS ""',
    ];
    for (const source of badAliases) {
      const parsed = parseLoadStatementsDetailed(`Label: SQL SELECT K FROM ${source};`);
      expect(parsed.statements[0].isParseable, source).toBe(false);
      expect(parsed.diagnostics, source).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "sql_source_identifier_unsupported" }),
      ]));
    }

    const badJoins = [
      "dbo.[]",
      'dbo.""',
      "OtherDb.dbo.Joined",
      "Server.Db.dbo.Joined",
    ];
    for (const joined of badJoins) {
      const parsed = parseLoadStatementsDetailed(
        `Label: SQL SELECT b.K FROM dbo.Base b JOIN ${joined} j ON b.K = j.K;`,
      );
      expect(parsed.statements[0].isParseable, joined).toBe(false);
      expect(parsed.diagnostics, joined).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "sql_join_identifier_unsupported" }),
      ]));
    }
  });

  it("preserves decoded quoted SQL segments and aliases as single identities", () => {
    const parsed = parseLoadStatementsDetailed(`
      Label: SQL SELECT K
      FROM dbo.[é.FROM] AS [α β]
      JOIN dbo.[x]]y] AS [j alias] ON [α β].K = [j alias].K;
    `);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.statements[0].source).toMatchObject({
      schema: "dbo",
      sourceTable: "é.FROM",
      sourceTableAlias: "α β",
      joins: [{
        schema: "dbo",
        table: "x]y",
        alias: "j alias",
        on: "[α β].K = [j alias].K",
      }],
    });
  });

  it("preserves SQL projection expressions and repeated identifier whitespace byte-for-byte", () => {
    const parsed = parseLoadStatementsDetailed(`
      Label: SQL SELECT [α β].K AS [κ λ],
        CONCAT(K, 'x  y') AS [fn out],
        CASE WHEN K = 1 THEN 'a  b' ELSE 'c' END AS [case out]
      FROM dbo.[é  FROM] AS [α  β]
      JOIN dbo.Other AS [j  alias] ON [α  β].K = [j  alias].K;
    `);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.statements[0].fields).toEqual([
      { alias: "κ λ", source: "[α β].K", isComputed: false, projectionKind: "direct_reference" },
      { alias: "fn out", source: "CONCAT(K, 'x  y')", isComputed: true, projectionKind: "sql_expression" },
      { alias: "case out", source: "CASE WHEN K = 1 THEN 'a  b' ELSE 'c' END", isComputed: true, projectionKind: "sql_expression" },
    ]);
    expect(parsed.statements[0].source).toMatchObject({
      schema: "dbo",
      sourceTable: "é  FROM",
      sourceTableAlias: "α  β",
      joins: [expect.objectContaining({ alias: "j  alias" })],
    });
  });

  it("marks duplicate defining labels ambiguous but ignores concatenate targets", () => {
    const duplicate = parseLoadStatementsDetailed(`
      A: LOAD K FROM first.qvd;
      A: LOAD V FROM second.qvd;
    `);
    expect(duplicate.statements).toHaveLength(2);
    expect(duplicate.statements.every((statement) => !statement.isParseable)).toBe(true);
    expect(duplicate.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_table_label", tableName: "A" }),
    ]));

    const identical = parseLoadStatementsDetailed(`
      A: LOAD K FROM first.qvd;
      A: LOAD K FROM second.qvd;
    `);
    expect(identical.diagnostics.some((item) => item.code === "duplicate_table_label")).toBe(true);

    const concat = parseLoadStatementsDetailed(`
      A: LOAD K FROM first.qvd;
      CONCATENATE (A) LOAD K FROM second.qvd;
    `);
    expect(concat.diagnostics.some((item) => item.code === "duplicate_table_label")).toBe(false);
  });

  it("classifies projections and preserves exact native SELECT clauses", () => {
    const parsed = parseLoadStatementsDetailed(`
      T: SQL SELECT DISTINCT *, [f(K)] AS Metric, NULL AS [Null Value],
        CURRENT_TIMESTAMP AS [Current Time], COALESCE(K, 0) AS C,
        K + SUM(V) AS [Total Value]
      FROM dbo.T
      GROUP BY K
      HAVING SUM(V) > 0
      ORDER BY K;
    `);
    expect(parsed.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "mixed_wildcard_projection", tableName: "T" }),
    ]));
    const statement = parsed.statements[0];
    expect(statement.isParseable).toBe(false);
    expect(statement.fields.map((field) => [field.alias, field.projectionKind])).toEqual([
      ["*", "wildcard"],
      ["Metric", "direct_reference"],
      ["Null Value", "sql_expression"],
      ["Current Time", "sql_expression"],
      ["C", "sql_expression"],
      ["Total Value", "sql_expression"],
    ]);
    expect(statement.source.nativeQuery).toBe(
      "SELECT DISTINCT *, [f(K)] AS Metric, NULL AS [Null Value],\n" +
      "        CURRENT_TIMESTAMP AS [Current Time], COALESCE(K, 0) AS C,\n" +
      "        K + SUM(V) AS [Total Value]\n" +
      "      FROM dbo.T\n" +
      "      GROUP BY K\n" +
      "      HAVING SUM(V) > 0\n" +
      "      ORDER BY K",
    );
    expect(statement.source.nativeQueryRequired).toBe(true);
  });

  it("classifies SQL value keywords independently from quoted physical names", () => {
    const parsed = parseLoadStatementsDetailed(`
      T: SQL SELECT CURRENT_USER AS CU, SYSTEM_USER AS SU,
        SESSION_USER AS Sess, USER AS U, CURRENT_TIMESTAMP AS TS,
        CURRENT_DATE AS D, CURRENT_TIME AS Tm, LOCALTIME AS LT,
        LOCALTIMESTAMP AS LTS, NULL AS N, TRUE AS B,
        [CURRENT_USER] AS PhysicalCurrentUser, [*] AS PhysicalStar
      FROM dbo.T;
    `);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.statements[0].fields.map((field) => field.projectionKind)).toEqual([
      "sql_expression", "sql_expression", "sql_expression", "sql_expression",
      "sql_expression", "sql_expression", "sql_expression", "sql_expression",
      "sql_expression", "sql_expression", "sql_expression",
      "direct_reference", "direct_reference",
    ]);
    expect(parsed.statements[0].selectAll).toBe(false);
  });

  it("derives select-all from wildcard source and qualified aliases from final segments", () => {
    const physicalStar = parseLoadStatements("T: SQL SELECT K AS [*] FROM dbo.T;")[0];
    expect(physicalStar.selectAll).toBe(false);
    expect(physicalStar.fields[0]).toMatchObject({ source: "K", alias: "*", projectionKind: "direct_reference" });

    const qualified = parseLoadStatements(`
      T: SQL SELECT a.K, [α β].[κ λ] FROM dbo.T AS a;
      W: SQL SELECT a.* FROM dbo.T AS a;
    `);
    expect(qualified[0].fields.map((field) => field.alias)).toEqual(["K", "κ λ"]);
    expect(qualified[0].fields.map((field) => field.source)).toEqual(["a.K", "[α β].[κ λ]"]);
    expect(qualified[0].selectAll).toBe(false);
    expect(qualified[1].fields[0]).toMatchObject({ source: "a.*", projectionKind: "wildcard" });
    expect(qualified[1].selectAll).toBe(true);
  });

  it("keeps Qlik and REST projection identities separate from SQL semantics", () => {
    const qlik = parseLoadStatements(`
      T: LOAD CURRENT_USER AS UserName, K, a.K FROM [lib://Data/x.qvd] (qvd);
    `)[0];
    expect(qlik.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: "CURRENT_USER", alias: "UserName", projectionKind: "direct_reference", isComputed: false }),
      expect.objectContaining({ source: "a.K", alias: "a.K", projectionKind: "direct_reference", isComputed: false }),
    ]));
    const sql = parseLoadStatements("S: SQL SELECT CURRENT_USER AS UserName FROM dbo.T;")[0];
    expect(sql.fields[0]).toMatchObject({ projectionKind: "sql_expression", isComputed: true });
  });

  it("classifies safely executable Qlik literal projections explicitly", () => {
    const parsed = parseLoadStatements(`
      T: LOAD K, 'O''Brien' AS Person, 'C:\\Temp\\' AS Directory,
        42 AS NumberValue, TRUE AS Yes, FALSE AS No, NULL AS Empty
      FROM [lib://Data/x.qvd] (qvd);
    `)[0];
    expect(parsed.isParseable).toBe(true);
    expect(parsed.fields.slice(1).map((field) => field.projectionKind)).toEqual([
      "qlik_literal", "qlik_literal", "qlik_literal",
      "qlik_literal", "qlik_literal", "qlik_literal",
    ]);
  });

  it("fails closed for every mixed wildcard projection but accepts sole wildcards", () => {
    for (const projection of ["*, K", "a.*, a.K", "*, COALESCE(K, 0) AS K0"]) {
      const parsed = parseLoadStatementsDetailed(`T: SQL SELECT ${projection} FROM dbo.T AS a;`);
      expect(parsed.statements[0].isParseable, projection).toBe(false);
      expect(parsed.statements[0].parserDiagnostics, projection).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "mixed_wildcard_projection", tableName: "T" }),
      ]));
    }
    expect(parseLoadStatements("T: SQL SELECT * FROM dbo.T;")[0]).toMatchObject({
      isParseable: true,
      selectAll: true,
    });
    expect(parseLoadStatements("T: SQL SELECT a.* FROM dbo.T AS a;")[0]).toMatchObject({
      isParseable: true,
      selectAll: true,
    });
  });

  it("treats backslashes literally when scanning quoted SQL text", () => {
    const parsed = parseLoadStatementsDetailed(
      "T: SQL SELECT 'C:\\Temp\\' AS Directory FROM dbo.T;",
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.statements[0]).toMatchObject({ isParseable: true });
    expect(parsed.statements[0].source.nativeQuery).toBe(
      "SELECT 'C:\\Temp\\' AS Directory FROM dbo.T",
    );
  });

  it("ignores LOAD and SELECT text inside bare URI paths", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: LOAD K FROM lib://Folder/LOAD/archive/SELECT/a.qvd;
      B: LOAD K, BOnly FROM http://host/SELECT/LOAD/b.csv;
    `);
    expect(parsed.statements.map((statement) => statement.source.filePath)).toEqual([
      "lib://Folder/LOAD/archive/SELECT/a.qvd",
      "http://host/SELECT/LOAD/b.csv",
    ]);
    expect(parsed.statements.map((statement) => statement.fields.map((field) => field.alias))).toEqual([
      ["K"], ["K", "BOnly"],
    ]);
    expect(parsed.diagnostics).toEqual([]);
  });

  it("ends a bare URI before an adjacent qualifier and real comment", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: LOAD K FROM lib://Folder/a.txt(txt)// real comment with LOAD Hidden
      ;
      B: LOAD K FROM b.qvd;
    `);
    expect(parsed.statements).toHaveLength(2);
    expect(parsed.statements[0].source).toMatchObject({
      filePath: "lib://Folder/a.txt",
      kind: "csv",
    });
    expect(parsed.statements[0].source.raw).toBe("FROM lib://Folder/a.txt (txt)");
    expect(parsed.diagnostics).toEqual([]);
  });

  it("keeps éWHERE and preceding outer éSQL as fields", () => {
    const file = parseLoadStatementsDetailed("A: LOAD éWHERE, K FROM a.qvd WHERE K > 0;");
    expect(file.statements[0].fields.map((field) => field.alias)).toEqual(["éWHERE", "K"]);
    expect(file.statements[0].whereClause).toBe("K > 0");

    const preceding = parseLoadStatementsDetailed(`
      A: LOAD éSQL, K
      SQL SELECT éSQL, K FROM dbo.Source;
    `);
    expect(preceding.statements[0].precedingOuterFields?.map((field) => field.alias)).toEqual(["éSQL", "K"]);
    expect(preceding.statements[0].source.sourceTable).toBe("Source");
    expect(preceding.diagnostics).toEqual([]);
  });

  it("keeps MAPPING semantics ahead of INLINE source dispatch", () => {
    const parsed = parseLoadStatementsDetailed(`
      MapA: MAPPING LOAD K, V INLINE [K,V
      1,x];
      B: LOAD K FROM b.qvd;
    `);
    expect(parsed.statements[0]).toMatchObject({
      tableName: "MapA",
      mappingKey: "K",
      mappingValue: "V",
      isParseable: false,
    });
  });

  it("parses SQL implicit aliases and diagnoses unsupported projections", () => {
    const valid = parseLoadStatementsDetailed(
      'A: SQL SELECT customer_id CustomerKey, SUM(x) "Total Value" FROM dbo.A;',
    );
    expect(valid.statements[0].fields.map((field) => field.alias)).toEqual([
      "CustomerKey",
      "Total Value",
    ]);
    expect(valid.diagnostics).toEqual([]);

    const unsupported = parseLoadStatementsDetailed(
      "A: SQL SELECT SUM(x), customer_id CustomerKey FROM dbo.A;",
    );
    expect(unsupported.statements[0].fields.map((field) => field.alias)).toEqual(["CustomerKey"]);
    expect(unsupported.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));
  });

  it("bubbles the same projection diagnostics through REST SELECT routing", () => {
    const valid = parseLoadStatementsDetailed(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT customer_id CustomerKey, SUM(x) Total
      FROM JSON (wrap on) "root";
    `);
    expect(valid.statements[0].source.kind).toBe("rest");
    expect(valid.statements[0].fields.map((field) => field.alias)).toEqual([
      "CustomerKey",
      "Total",
    ]);
    expect(valid.diagnostics).toEqual([]);

    const unsupported = parseLoadStatementsDetailed(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT SUM(x), customer_id CustomerKey
      FROM JSON (wrap on) "root";
    `);
    expect(unsupported.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));
  });

  it("never invents aliases from incomplete arithmetic or bare CASE END", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: SQL SELECT x + y, z + v,
        CASE WHEN x = 1 THEN customer_id END,
        CASE WHEN x = 1 THEN customer_id END CustomerKey
      FROM dbo.A;
    `);
    expect(parsed.statements[0].fields).toEqual([
      expect.objectContaining({ alias: "CustomerKey" }),
    ]);
    expect(parsed.diagnostics.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);
  });

  it("retains safe REST siblings beside unsupported projections", () => {
    const parsed = parseLoadStatementsDetailed(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT SUM(x), x + y, customer_id CustomerKey
      FROM JSON (wrap on) "root";
    `);
    expect(parsed.statements[0].fields.map((field) => field.alias)).toEqual(["CustomerKey"]);
    expect(parsed.diagnostics.filter((item) => item.code === "expression_without_alias")).toHaveLength(2);
  });

  it.each([
    "name COLLATE Latin1_General_CI_AS",
    "event_time AT TIME ZONE UTC",
    "SUM(x) OVER window_name",
    "x + y",
    "x::text Casted",
  ])("rejects unsupported implicit-alias source shape: %s", (projection) => {
    const parsed = parseLoadStatementsDetailed(`A: SQL SELECT ${projection} FROM dbo.A;`);
    expect(parsed.statements[0].fields).toEqual([]);
    expect(parsed.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));
  });

  it("rejects COLLATE tails in SQL and REST while preserving safe siblings", () => {
    const sql = parseLoadStatementsDetailed(
      "A: SQL SELECT name COLLATE Latin1_General_CI_AS, customer_id CustomerKey FROM SA;",
    );
    expect(sql.statements[0].fields.map((field) => field.alias)).toEqual(["CustomerKey"]);
    expect(sql.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));

    const rest = parseLoadStatementsDetailed(`
      LIB CONNECT TO 'Orders REST';
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, customer_id CustomerKey
      FROM JSON (wrap on) "root";
    `);
    expect(rest.statements[0].fields.map((field) => field.alias)).toEqual(["CustomerKey"]);
    expect(rest.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));
  });

  it("preserves exact case for Qlik table and field identities", () => {
    const parsed = parseLoadStatementsDetailed(
      "A: LOAD K, k FROM a.qvd; a: LOAD K FROM b.qvd;",
    );
    expect(parsed.statements.map((statement) => statement.tableName)).toEqual(["A", "a"]);
    expect(parsed.statements[0].fields.map((field) => field.alias)).toEqual(["K", "k"]);
  });

  it("preserves decoded identifier code points and interior whitespace exactly", () => {
    const parsed = parseLoadStatementsDetailed(`
      [ A ]: LOAD [Ｋ], [ K], [K ], [é], [é] FROM a.qvd;
      B: LOAD Ｋ FROM b.qvd;
    `);
    expect(parsed.statements[0].tableName).toBe(" A ");
    expect(parsed.statements[0].fields.map((field) => field.alias)).toEqual([
      "Ｋ", " K", "K ", "é", "é",
    ]);
    expect(parsed.statements[1].fields[0].alias).toBe("Ｋ");
  });

  it.each(["Ｔ", "é", "é"])(
    "uses the Unicode identifier token span for bare CONCATENATE target %s",
    (target) => {
      const parsed = parseLoadStatementsDetailed(`
        ${target}: LOAD K FROM a.qvd;
        CONCATENATE (${target}) LOAD V FROM b.qvd;
        C: LOAD V, COnly FROM c.qvd;
      `);
      expect(parsed.statements).toHaveLength(3);
      expect(parsed.statements[0].tableName).toBe(target);
      expect(parsed.statements[1].concatenateInto).toBe(target);
      expect(parsed.diagnostics).toEqual([]);
    },
  );

  it("fails closed when a top-level LOAD-bearing form misses dispatch", () => {
    const parsed = parseLoadStatementsDetailed("ODD PREFIX LOAD K FROM a.qvd;");
    expect(parsed.statements).toEqual([]);
    expect(parsed.diagnostics).toEqual([
      expect.objectContaining({ code: "unparsed_load_bearing_statement" }),
    ]);
  });

  it("does not treat LOAD text inside strings or comments as load-bearing", () => {
    const parsed = parseLoadStatementsDetailed(`
      LET v = 'LOAD K FROM hidden.qvd';
      // LOAD X FROM comment.qvd;
      /* LOAD Y FROM block-comment.qvd; */
    `);
    expect(parsed.statements).toEqual([]);
    expect(parsed.diagnostics).toEqual([]);
  });

  it("uses Unicode code-point boundaries for top-level keywords", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: LOAD éFROM, FROMé, 𐐀FROM, FROM𐐀, ＦＲＯＭ, K FROM a.qvd;
      B: LOAD é, BOnly FROM b.qvd;
    `);
    expect(parsed.statements).toHaveLength(2);
    expect(parsed.statements[0].fields.map((field) => field.alias)).toEqual([
      "éFROM", "FROMé", "𐐀FROM", "FROM𐐀", "ＦＲＯＭ", "K",
    ]);
    expect(parsed.statements[0].source.filePath).toBe("a.qvd");
    expect(parsed.statements[1].fields.map((field) => field.alias)).toEqual(["é", "BOnly"]);
    expect(parsed.diagnostics).toEqual([]);
  });
});

describe("splitStatements", () => {
  it("preserves bare URI schemes across consecutive statements", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: LOAD K FROM lib://Files/a.qvd; B: LOAD BOnly FROM http://host/path/b.csv;
      C: LOAD COnly FROM https://host/path/c.csv; D: LOAD DOnly FROM file://server/share/d.qvd;
    `);
    expect(parsed.statements.map((statement) => statement.tableName)).toEqual(["A", "B", "C", "D"]);
    expect(parsed.statements.map((statement) => statement.source.filePath)).toEqual([
      "lib://Files/a.qvd",
      "http://host/path/b.csv",
      "https://host/path/c.csv",
      "file://server/share/d.qvd",
    ]);
  });

  it("ends a URI token before a real line comment and preserves bracketed URIs", () => {
    const parsed = parseLoadStatementsDetailed(`
      A: LOAD K FROM lib://Files/a.qvd; // real comment with LOAD Hidden
      B: LOAD BOnly FROM [lib://Files/b.qvd];
      C: LOAD COnly FROM https://host/a//b/c.csv;
    `);
    expect(parsed.statements.map((statement) => statement.tableName)).toEqual(["A", "B", "C"]);
    expect(parsed.statements.map((statement) => statement.source.filePath)).toEqual([
      "lib://Files/a.qvd",
      "lib://Files/b.qvd",
      "https://host/a//b/c.csv",
    ]);
    expect(parsed.statements.map((statement) => statement.fields.map((field) => field.alias))).toEqual([
      ["K"], ["BOnly"], ["COnly"],
    ]);
    expect(parsed.diagnostics).toEqual([]);
  });
  it("splits on top-level semicolons", () => {
    expect(splitStatements("LOAD a; LOAD b; LOAD c;")).toEqual([
      "LOAD a",
      "LOAD b",
      "LOAD c",
    ]);
  });

  it("respects strings — no split on ; inside quotes", () => {
    const out = splitStatements("LOAD x WHERE y = 'a;b'; LOAD z;");
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("a;b");
  });

  it("respects bracket literals (Qlik [identifier with ;])", () => {
    const out = splitStatements("LOAD [Strange;Field] FROM x; LOAD y;");
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("Strange;Field");
  });

  it("strips // line comments and /* block */ comments", () => {
    const out = splitStatements(`
      // header comment ;
      LOAD a /* inline */ FROM x;
      // trailing
    `);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/LOAD a\s+FROM x/);
  });

  it("does not interpret comment markers inside quoted values", () => {
    const out = splitStatements(
      "LOAD 'https://host/a//b' AS Url, 'a/*b*/c' AS Marker FROM x; // real comment",
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("https://host/a//b");
    expect(out[0]).toContain("a/*b*/c");
  });

  it("strips REM ... ; block comments", () => {
    const out = splitStatements("REM this is a comment; LOAD a FROM x;");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/LOAD a/);
  });
});

describe("parseFieldList", () => {
  it("parses bare columns", () => {
    const f = parseFieldList("OrderID, CustomerID, OrderDate");
    expect(f).toHaveLength(3);
    expect(f.map((x) => x.alias)).toEqual(["OrderID", "CustomerID", "OrderDate"]);
    expect(f.every((x) => !x.isComputed)).toBe(true);
  });

  it("parses AS renames", () => {
    const f = parseFieldList("OrderID, CustomerID as Customer");
    expect(f[1]).toMatchObject({ alias: "Customer", source: "CustomerID" });
  });

  it("flags computed fields", () => {
    const f = parseFieldList("Sum(Amount) as Total, OrderID");
    expect(f[0].isComputed).toBe(true);
    expect(f[0].alias).toBe("Total");
    expect(f[1].isComputed).toBe(false);
  });

  it("does not split on commas inside parens", () => {
    const f = parseFieldList("If(x>0, 'big', 'small') as Bucket, OrderID");
    expect(f).toHaveLength(2);
    expect(f[0].alias).toBe("Bucket");
  });

  it("infers Date#/Num#/Money/Timestamp# casts", () => {
    const f = parseFieldList(
      "Date#(OrderDate,'YYYY-MM-DD') as OrderDate, Num#(Amount) as Amount, Money(Total) as Total, Timestamp#(Ts) as Ts",
    );
    expect(f.find((x) => x.alias === "OrderDate")?.castTo).toBe("date");
    expect(f.find((x) => x.alias === "Amount")?.castTo).toBe("number");
    expect(f.find((x) => x.alias === "Total")?.castTo).toBe("number");
    expect(f.find((x) => x.alias === "Ts")?.castTo).toBe("datetime");
  });

  it("returns single * field for SELECT *", () => {
    const f = parseFieldList("*");
    expect(f).toEqual([{ alias: "*", source: "*", isComputed: false, projectionKind: "wildcard" }]);
  });
});

describe("parseLoadStatements — file sources", () => {
  it("classifies CSV from .csv extension and (txt) qualifier", () => {
    const stmts = parseLoadStatements(`
      Orders:
      LOAD OrderID, CustomerID, OrderDate
      FROM [lib://Sales/orders.csv] (txt, codepage is 1252, embedded labels, delimiter is ',', msq);
    `);
    expect(stmts).toHaveLength(1);
    const s = stmts[0];
    expect(s.tableName).toBe("Orders");
    expect(s.isParseable).toBe(true);
    expect(s.source.kind).toBe("csv");
    expect(s.source.delimiter).toBe(",");
    expect(s.source.hasHeader).toBe(true);
    expect(s.source.connectionName).toBe("Sales");
    expect(s.fields.map((f) => f.alias)).toEqual(["OrderID", "CustomerID", "OrderDate"]);
  });

  it("classifies Excel and extracts sheet name", () => {
    const stmts = parseLoadStatements(`
      Products:
      LOAD * FROM [lib://Excel/products.xlsx] (ooxml, embedded labels, table is Sheet1);
    `);
    expect(stmts[0].source.kind).toBe("excel");
    expect(stmts[0].source.sheet).toBe("Sheet1");
    expect(stmts[0].selectAll).toBe(true);
  });

  it("classifies QVD by extension", () => {
    const stmts = parseLoadStatements(
      "LOAD * FROM [lib://QVDs/Orders.qvd] (qvd);",
    );
    expect(stmts[0].source.kind).toBe("qvd");
  });

  it("classifies XML by extension", () => {
    const stmts = parseLoadStatements(
      "LOAD a, b FROM [lib://X/data.xml] (xml);",
    );
    expect(stmts[0].source.kind).toBe("xml");
  });

  it("classifies SharePoint by connection name", () => {
    const stmts = parseLoadStatements(
      "LOAD * FROM [lib://SharePoint_HR/employees.xlsx] (ooxml, embedded labels);",
    );
    expect(stmts[0].source.kind).toBe("sharepoint");
  });
});

describe("parseLoadStatements — SQL sources", () => {
  it("classifies SQL Server from LIB CONNECT TO + SQL SELECT", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      Customers:
      SQL SELECT CustomerID, FirstName, LastName
      FROM dbo.Customers
      WHERE Active = 1;
    `);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].source.kind).toBe("sql_server");
    expect(stmts[0].source.connectionName).toBe("OurSqlServer");
    expect(stmts[0].source.schema).toBe("dbo");
    expect(stmts[0].source.sourceTable).toBe("Customers");
    expect(stmts[0].whereClause).toContain("Active = 1");
    expect(stmts[0].fields.map((f) => f.alias)).toEqual(["CustomerID", "FirstName", "LastName"]);
  });

  it("infers Oracle from connection name", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OracleProd';
      SQL SELECT * FROM HR.EMPLOYEES;
    `);
    expect(stmts[0].source.kind).toBe("oracle");
  });

  it("infers ODBC from connection name", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'LegacyODBC_DSN';
      SQL SELECT * FROM legacy.t1;
    `);
    expect(stmts[0].source.kind).toBe("odbc");
  });

  it("handles bare SELECT (no SQL prefix)", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      SELECT a, b FROM t;
    `);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].source.sourceTable).toBe("t");
  });
});

describe("parseLoadStatements — unparseable shapes", () => {
  it("flags RESIDENT loads as placeholder", () => {
    const stmts = parseLoadStatements(`
      Tmp:
      LOAD CustomerID, Sum(Amount) as Total
      RESIDENT Orders
      GROUP BY CustomerID;
    `);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].source.kind).toBe("resident");
    expect(stmts[0].parseFailReason).toMatch(/resident_load/);
  });

  // Task #296 — well-formed INLINE literals are now parseable (the data IS
  // the statement); malformed literals still fall back to an explicit
  // placeholder, never a silent drop.
  it("parses a well-formed INLINE table into header + rows", () => {
    const stmts = parseLoadStatements(`
      Lookup:
      LOAD * INLINE [
        Code, Label
        A, Apple
        B, Banana
      ];
    `);
    expect(stmts[0].isParseable).toBe(true);
    expect(stmts[0].source.kind).toBe("inline");
    expect(stmts[0].inlineHeader).toEqual(["Code", "Label"]);
    expect(stmts[0].inlineRows).toEqual([
      ["A", "Apple"],
      ["B", "Banana"],
    ]);
  });

  it("honors quoted values and pads short INLINE rows", () => {
    const stmts = parseLoadStatements(`
      L:
      LOAD * INLINE [
        Code, Label
        A, 'Apple, Red'
        B
      ];
    `);
    expect(stmts[0].isParseable).toBe(true);
    expect(stmts[0].inlineRows).toEqual([
      ["A", "Apple, Red"],
      ["B", ""],
    ]);
  });

  it("flags a malformed INLINE table (row wider than header) as placeholder", () => {
    const stmts = parseLoadStatements(`
      L:
      LOAD * INLINE [
        Code
        A, Apple
      ];
    `);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].parseFailReason).toMatch(/inline_table_unsupported/);
    expect(stmts[0].parseFailReason).toMatch(/row 1/);
  });

  // Task #296 — transform-load prefixes are captured explicitly. Before this,
  // paren-arg forms (IntervalMatch(...), CrossTable(...)) were silently
  // DROPPED from the statement list and paren-less forms (GENERIC LOAD) were
  // silently swallowed as plain loads.
  it("captures IntervalMatch(field) LOAD as an explicit unsupported prefix (was silently dropped)", () => {
    const stmts = parseLoadStatements(`
      INNER JOIN IntervalMatch(EventDate)
      LOAD IntervalStart, IntervalEnd RESIDENT Intervals;
    `);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].loadPrefix).toBe("intervalmatch");
    expect(stmts[0].loadPrefixArgs).toBe("EventDate");
    expect(stmts[0].parseFailReason).toMatch(/^intervalmatch_load_unsupported/);
  });

  it("captures CROSSTABLE(attr, data, 2) LOAD with a file source (was silently dropped)", () => {
    const stmts = parseLoadStatements(`
      Sales:
      CROSSTABLE(Month, Amount, 2)
      LOAD Region, Product, Jan, Feb, Mar FROM [lib://X/sales.xlsx] (ooxml, embedded labels, table is Sheet1);
    `);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].loadPrefix).toBe("crosstable");
    expect(stmts[0].loadPrefixArgs).toBe("Month, Amount, 2");
    // Inner LOAD's source binding survives for provenance.
    expect(stmts[0].source.kind).toBe("excel");
  });

  it("captures paren-less GENERIC LOAD (was silently swallowed as a plain load)", () => {
    const stmts = parseLoadStatements(`
      GENERIC LOAD Key, Attr, Value FROM [lib://X/attrs.csv] (txt);
    `);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].loadPrefix).toBe("generic");
    expect(stmts[0].loadPrefixArgs).toBeUndefined();
  });

  it("distinguishes HIERARCHYBELONGSTO from HIERARCHY", () => {
    const stmts = parseLoadStatements(`
      H1:
      HIERARCHY(NodeID, ParentID, NodeName)
      LOAD NodeID, ParentID, NodeName FROM [lib://X/nodes.csv] (txt);
      H2:
      HIERARCHYBELONGSTO(NodeID, ParentID, NodeName, AncestorID, AncestorName)
      LOAD NodeID, ParentID, NodeName FROM [lib://X/nodes.csv] (txt);
    `);
    expect(stmts).toHaveLength(2);
    expect(stmts[0].loadPrefix).toBe("hierarchy");
    expect(stmts[1].loadPrefix).toBe("hierarchybelongsto");
  });

  it("flags MAPPING LOAD as placeholder", () => {
    const stmts = parseLoadStatements(`
      MAPPING LOAD Code, Label FROM [lib://X/map.csv] (txt);
    `);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].parseFailReason).toMatch(/mapping/);
  });

  it("flags MAPPING LOAD with table-name prefix as placeholder (regression)", () => {
    // `Map1: MAPPING LOAD ...` previously slipped past the `^MAPPING\s+`
    // check because the regex was tested against `raw` (with prefix), not
    // `body` (post-strip).
    const stmts = parseLoadStatements(`
      Map1:
      MAPPING LOAD Code, Label FROM [lib://X/map.csv] (txt);
    `);
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].parseFailReason).toMatch(/^mapping_load_unsupported/);
  });
});

describe("parseLoadStatements — Task #84 V2 structured capture", () => {
  it("captures fields + WHERE on a RESIDENT load", () => {
    const stmts = parseLoadStatements(`
      Filtered:
      LOAD CustomerID, OrderDate, Total
      RESIDENT Orders
      WHERE Total > 100;
    `);
    expect(stmts[0].source.kind).toBe("resident");
    expect(stmts[0].source.sourceTable).toBe("Orders");
    expect(stmts[0].fields.map((f) => f.alias)).toEqual(["CustomerID", "OrderDate", "Total"]);
    expect(stmts[0].whereClause).toMatch(/Total > 100/);
  });

  it("captures key/value on a MAPPING LOAD", () => {
    const stmts = parseLoadStatements(`
      ProductMap:
      MAPPING LOAD ProductCode, ProductName FROM [lib://X/products.csv] (txt, embedded labels);
    `);
    expect(stmts[0].mappingKey).toBe("ProductCode");
    expect(stmts[0].mappingValue).toBe("ProductName");
    expect(stmts[0].source.kind).toBe("csv");
  });

  it("captures CONCATENATE target on prefixed LOAD", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      CONCATENATE (Sales) SQL SELECT * FROM dbo.SalesArchive;
    `);
    expect(stmts[0].concatenateInto).toBe("Sales");
    expect(stmts[0].isParseable).toBe(true);
  });

  it("captures implicit CONCATENATE", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      CONCATENATE SQL SELECT * FROM dbo.SalesArchive;
    `);
    expect(stmts[0].concatenateInto).toBe("<implicit>");
  });

  it("captures BINARY load path", () => {
    const stmts = parseLoadStatements(`BINARY [lib://Apps/upstream.qvf];`);
    expect(stmts[0].source.kind).toBe("binary");
    expect(stmts[0].binaryPath).toBe("lib://Apps/upstream.qvf");
    expect(stmts[0].isParseable).toBe(false);
    expect(stmts[0].parseFailReason).toMatch(/binary_load/);
  });

  it("captures outer field projections on a PRECEDING LOAD", () => {
    const stmts = parseLoadStatements(`
      Renamed:
      LOAD CustomerID, OrderTotal as Total
      LOAD CustomerID, OrderTotal FROM [lib://X/orders.qvd] (qvd);
    `);
    expect(stmts[0].precedingOuterFields?.map((f) => f.alias)).toEqual(["CustomerID", "Total"]);
    expect(stmts[0].source.kind).toBe("qvd");
  });

  it("PRECEDING LOAD over inner SQL SELECT routes through structured parser", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      Renamed:
      LOAD CustomerID, OrderTotal as Total
      SQL SELECT CustomerID, OrderTotal FROM dbo.Orders;
    `);
    expect(stmts[0].precedingOuterFields?.map((f) => f.alias)).toEqual(["CustomerID", "Total"]);
    expect(stmts[0].source.kind).toBe("sql_server");
    expect(stmts[0].source.sourceTable).toBe("Orders");
  });

  it("preserves unsupported inner projection diagnostics through recursive preceding layers", () => {
    const parsed = parseLoadStatementsDetailed(`
      Events:
      LOAD Date(Floor(CreatedAt))
      LOAD Date(Floor(CreatedAt)), Safe
      LOAD CreatedAt, Safe FROM [lib://X/events.csv] (txt, embedded labels);
      Control:
      LOAD Safe FROM [lib://X/control.csv] (txt, embedded labels);
    `);
    const events = parsed.statements.find((statement) => statement.tableName === "Events")!;
    expect(events.precedingProjectionLayers).toHaveLength(2);
    expect(events.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: "expression_without_alias",
        message: expect.stringContaining("inner layer"),
      }),
    ]));
    expect(parsed.diagnostics.some((item) =>
      item.tableName === "Events" && item.code === "expression_without_alias"
    )).toBe(true);
    expect(parsed.statements.find((statement) => statement.tableName === "Control")?.parserDiagnostics)
      .toBeUndefined();
  });
});

describe("parseLoadStatements — JOIN extraction", () => {
  it("extracts a single INNER JOIN with verbatim ON predicate", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT c.Id, o.Total FROM dbo.Customers c
        INNER JOIN dbo.Orders o ON c.Id = o.CustomerId;
    `);
    expect(stmts[0].source.joins).toHaveLength(1);
    expect(stmts[0].source.joins![0]).toMatchObject({
      type: "inner",
      schema: "dbo",
      table: "Orders",
    });
    expect(stmts[0].source.joins![0].on).toMatch(/c\.Id = o\.CustomerId/);
  });

  it("extracts LEFT OUTER JOIN with WHERE boundary", () => {
    const stmts = parseLoadStatements(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT * FROM dbo.A
        LEFT OUTER JOIN dbo.B ON A.Id = B.AId
        WHERE A.Active = 1;
    `);
    expect(stmts[0].source.joins![0].type).toBe("left");
    expect(stmts[0].source.joins![0].on).toBe("A.Id = B.AId");
    expect(stmts[0].whereClause).toBe("A.Active = 1");
  });
});

describe("parseLoadStatements — multi-statement scripts", () => {
  it("parses an end-to-end mixed script", () => {
    const script = `
      // Connection setup
      LIB CONNECT TO 'OurSqlServer';

      Customers:
      SQL SELECT CustomerID, Name FROM dbo.Customers;

      Orders:
      LOAD OrderID, CustomerID, OrderDate, Amount
      FROM [lib://Sales/orders.csv] (txt, embedded labels, delimiter is ',');

      Products:
      LOAD * FROM [lib://Excel/products.xlsx] (ooxml, embedded labels, table is Sheet1);
    `;
    const stmts = parseLoadStatements(script);
    expect(stmts).toHaveLength(3);
    expect(stmts.map((s) => s.tableName)).toEqual(["Customers", "Orders", "Products"]);
    expect(stmts.map((s) => s.source.kind)).toEqual(["sql_server", "csv", "excel"]);
    expect(stmts.every((s) => s.isParseable)).toBe(true);
  });
});

/**
 * Task #296 (review follow-up) — control-flow lines carry no semicolons, so
 * before the strip they merged into the adjacent statement and silently
 * dropped its load. These lock the strip + its safety boundaries.
 */
describe("parseLoadStatements — control-flow line stripping", () => {
  it("parses a load wrapped in IF…END IF", () => {
    const stmts = parseLoadStatements(
      [
        "IF '$(vEnv)' = 'prod' THEN",
        "Sales:",
        "SQL SELECT Id FROM dbo.Sales;",
        "END IF",
      ].join("\n"),
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].tableName).toBe("Sales");
    expect(stmts[0].source.kind).toBe("sql_server");
  });

  it("parses a transform-prefix load immediately after END IF", () => {
    const stmts = parseLoadStatements(
      [
        "IF 1=1 THEN",
        "END IF",
        "INNER JOIN IntervalMatch(EventDate)",
        "LOAD IntervalStart, IntervalEnd RESIDENT Intervals;",
      ].join("\n"),
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].loadPrefix).toBe("intervalmatch");
  });

  it("parses loads inside FOR…NEXT and SUB…END SUB blocks", () => {
    const stmts = parseLoadStatements(
      [
        "SUB LoadAll(pName)",
        "FOR i = 1 to 3",
        "T:",
        "LOAD 1 AS X AUTOGENERATE 1;",
        "NEXT i",
        "END SUB",
        "CALL LoadAll('x')",
      ].join("\n"),
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].tableName).toBe("T");
  });

  it("never strips control-flow keywords inside an INLINE literal", () => {
    const stmts = parseLoadStatements(
      [
        "Keywords:",
        "LOAD * INLINE [",
        "Word",
        "ELSE",
        "NEXT",
        "];",
      ].join("\n"),
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].inlineRows).toEqual([["ELSE"], ["NEXT"]]);
  });

  it("does not rescue a load sharing a line with a control-flow clause", () => {
    // Kept whole deliberately — the parse-completeness caveat discloses it.
    const stmts = parseLoadStatements(
      "IF 1=1 THEN T: LOAD 1 AS X AUTOGENERATE 1; END IF",
    );
    expect(stmts).toHaveLength(0);
  });
});

/**
 * Review fix — KEEP-qualified transform prefixes (`LEFT KEEP IntervalMatch(...)
 * LOAD …`) were still silently dropped: TRANSFORM_PREFIX_RE accepted only JOIN
 * qualifiers. KEEP shares JOIN's full qualifier grammar.
 */
describe("parseLoadStatements — KEEP-qualified transform prefixes", () => {
  it("parses LEFT KEEP IntervalMatch(...) LOAD as a prefix statement", () => {
    const stmts = parseLoadStatements(
      "LEFT KEEP IntervalMatch(EventDate)\nLOAD IntervalStart, IntervalEnd RESIDENT Intervals;",
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].loadPrefix).toBe("intervalmatch");
    expect(stmts[0].loadPrefixArgs).toBe("EventDate");
  });

  it("parses INNER KEEP (Dim) CrossTable(...) LOAD with a paren target", () => {
    const stmts = parseLoadStatements(
      "INNER KEEP (Dim) CrossTable(Attr, Val, 2)\nLOAD Region, Product, Jan, Feb FROM [lib://X/sales.csv] (txt);",
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].loadPrefix).toBe("crosstable");
    expect(stmts[0].loadPrefixArgs).toBe("Attr, Val, 2");
  });

  it("parses a bare KEEP GENERIC LOAD (paren-less prefix)", () => {
    const stmts = parseLoadStatements(
      "KEEP GENERIC LOAD Id, Attr, Val RESIDENT T;",
    );
    expect(stmts).toHaveLength(1);
    expect(stmts[0].loadPrefix).toBe("generic");
  });
});
