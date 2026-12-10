import { describe, it, expect } from "vitest";
import { parseLoadStatements } from "./loadStatementParser";
import {
  createParameterRegistry,
  buildExternalQueryContext,
  encodeMTextLiteral,
  emitPowerQueryM,
  isDbSource,
  renderParameterExpressions,
  translateWhereToM,
  type QvdRegistryHit,
  type QvdRegistryLookup,
} from "./powerQueryEmitter";
import { buildScriptCompositionState } from "./scriptComposition";
describe("stateful script composition", () => {
  it("uses the outermost preceding output schema for automatic matching", () => {
    const statements = parseLoadStatements(`
      A: LOAD Final FROM [lib://X/a.csv] (txt, embedded labels);
      B: LOAD K as Final LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
    `);
    const state = buildScriptCompositionState(statements);
    expect(state.decisions.map((decision) => decision.kind)).toEqual([
      "create",
      "automatic_concatenate",
    ]);
    expect(state.decisions[1].effectiveTableName).toBe("A");
  });

  it("does not match an inner field hidden by the outermost preceding projection", () => {
    const statements = parseLoadStatements(`
      A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      B: LOAD K as Final LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
    `);
    expect(buildScriptCompositionState(statements).decisions.map((decision) => decision.kind))
      .toEqual(["create", "create"]);
  });

  it("registers a NOCONCATENATE table for later automatic matching", () => {
    const statements = parseLoadStatements(`
      A: NOCONCATENATE LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      B: LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
    `);
    const decisions = buildScriptCompositionState(statements).decisions;
    expect(decisions.map((decision) => decision.kind)).toEqual([
      "no_concatenate",
      "automatic_concatenate",
    ]);
    expect(decisions[1].effectiveTableName).toBe("A");
  });

  it("reindexes the union schema after explicit concatenation", () => {
    const statements = parseLoadStatements(`
      A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD V FROM [lib://X/v.csv] (txt, embedded labels);
      C: LOAD K FROM [lib://X/c.csv] (txt, embedded labels);
    `);
    const state = buildScriptCompositionState(statements);
    expect(state.decisions.map((decision) => decision.kind)).toEqual([
      "create",
      "explicit_concatenate",
      "create",
    ]);
    expect(state.finalTableSchemas.get("A")).toEqual(["K", "V"]);
  });

  it("preflights unmaterialized composition with V2 both disabled and enabled", () => {
    const statements = parseLoadStatements(`
      A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      B: LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
    `);
    const context = buildExternalQueryContext(statements);
    for (const v2 of [false, true]) {
      const emitted = emitPowerQueryM(
        statements[1],
        createParameterRegistry(),
        undefined,
        {
          v2,
          externalQueryNameCounts: context.nameCounts,
          externalQueryDependencyIssues: context.dependencyIssues,
          compositionDecision: context.compositionDecisions.get(statements[1]),
        },
      );
      expect(emitted.fidelity).toBe("placeholder");
      expect(emitted.reason).toContain("implicit_concatenation_unmaterialized");
    }
  });
});


function decodeMTextLiteral(literal: string): string {
  const body = literal.slice(1, -1);
  let out = "";
  for (let index = 0; index < body.length;) {
    if (body.startsWith('""', index)) { out += '"'; index += 2; continue; }
    const escape = body.slice(index).match(/^#\((cr|lf|tab|#)\)/);
    if (escape) {
      out += escape[1] === "cr" ? "\r" : escape[1] === "lf" ? "\n" : escape[1] === "tab" ? "\t" : "#";
      index += escape[0].length;
      continue;
    }
    out += body[index++];
  }
  return out;
}

function emit(script: string) {
  const reg = createParameterRegistry();
  const stmts = parseLoadStatements(script);
  const out = stmts.map((s) => ({ stmt: s, emit: emitPowerQueryM(s, reg) }));
  return { reg, out };
}

describe("emitPowerQueryM — SQL Server", () => {
  it("emits Sql.Database with Server+Database parameters", () => {
    const { reg, out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      Customers:
      SQL SELECT CustomerID, Name FROM dbo.Customers;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("Sql.Database(");
    expect(e.m).toContain('Schema="dbo"');
    expect(e.m).toContain('Item="Customers"');
    expect(e.parametersUsed).toEqual(["P_OurSqlServer_Server", "P_OurSqlServer_Database"]);
    const params = reg.list().map((p) => p.name);
    expect(params).toContain("P_OurSqlServer_Server");
    expect(params).toContain("P_OurSqlServer_Database");
  });

  it("dedupes parameters across multiple tables on the same connection", () => {
    const { reg } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      A: SQL SELECT * FROM dbo.A;
      B: SQL SELECT * FROM dbo.B;
      C: SQL SELECT * FROM dbo.C;
    `);
    const params = reg.list().map((p) => p.name);
    expect(params.sort()).toEqual(["P_OurSqlServer_Database", "P_OurSqlServer_Server"]);
  });

  it("applies field projection + renames + casts", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      Customers:
      SQL SELECT CustomerID, Name FROM dbo.Customers;
    `);
    expect(out[0].emit.m).toContain('Table.SelectColumns');
    expect(out[0].emit.m).toContain('"CustomerID"');
  });

  it("preserves simple WHERE clauses in exact native SQL", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT a FROM dbo.t WHERE x > 0;
    `);
    expect(out[0].emit.m).toContain("Value.NativeQuery");
    expect(out[0].emit.m).toContain("SELECT a FROM dbo.t WHERE x > 0");
  });

  it("translates AND-composed predicates with string + numeric literals", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT a FROM dbo.t WHERE Status = 'Active' AND Amount >= 100;
    `);
    expect(out[0].emit.m).toContain("WHERE Status = 'Active' AND Amount >= 100");
  });

  it("preserves complex SQL WHERE predicates through native execution", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT a FROM dbo.t WHERE GETDATE() > '2024-01-01';
    `);
    expect(out[0].emit.m).toContain("SELECT a FROM dbo.t WHERE GETDATE() > '2024-01-01'");
    expect(out[0].emit.fidelity).toBe("real");
  });

  it("emits Value.NativeQuery when SQL SELECT has JOINs (table-nav can't represent joins)", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT c.Id, o.Total FROM dbo.Customers c
        INNER JOIN dbo.Orders o ON c.Id = o.CustomerId
        WHERE o.Total > 100;
    `);
    expect(out[0].emit.m).toMatch(/Value\.NativeQuery\(Source, /);
    expect(out[0].emit.m).toMatch(/INNER JOIN dbo\.Orders o/);
    expect(out[0].emit.m).toMatch(/ON c\.Id = o\.CustomerId/);
    // FROM-table alias `c` MUST appear in the synthesized SQL — without it
    // the ON predicate `c.Id = o.CustomerId` references an unbound name and
    // the database engine rejects the query at refresh time. Regression
    // guard for the architect's "JOIN aliases not preserved" finding.
    expect(out[0].emit.m).toMatch(/FROM dbo\.Customers c/);
    expect(out[0].emit.m).toMatch(/WHERE o\.Total > 100/);
    expect(out[0].emit.fidelity).toBe("real");
  });

  it("quotes and escapes decoded Unicode SQL Server source and alias segments", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT K FROM dbo.[é.FROM] AS [α β]
        INNER JOIN dbo.[x]]y] AS [j alias]
        ON [α β].K = [j alias].K;
    `);
    expect(out[0].emit.fidelity).toBe("real");
    expect(out[0].emit.m).toContain(
      "FROM dbo.[é.FROM] AS [α β]#(lf)        INNER JOIN dbo.[x]]y] AS [j alias]#(lf)        ON [α β].K = [j alias].K",
    );
  });

  it("preserves lexical whitespace and safely renders native SQL projections", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT [α β].K AS [κ λ],
        CONCAT(K, 'x  y') AS [fn out],
        CASE WHEN K = 1 THEN 'a  b' ELSE 'c' END AS [case out],
        'lit  val' AS [κ]]λ]
      FROM dbo.[é  FROM] AS [α  β]
      INNER JOIN dbo.Other AS [j  alias]
        ON [α  β].K = [j  alias].K;
    `);
    const m = out[0].emit.m;
    expect(out[0].emit.fidelity).toBe("real");
    expect(m).toContain("[α β].K AS [κ λ]");
    expect(m).toContain("CONCAT(K, 'x  y') AS [fn out]");
    expect(m).toContain("CASE WHEN K = 1 THEN 'a  b' ELSE 'c' END AS [case out]");
    expect(m).toContain("'lit  val' AS [κ]]λ]");
    expect(m).toContain("FROM dbo.[é  FROM] AS [α  β]");
    expect(m).toContain("INNER JOIN dbo.Other AS [j  alias]");
    expect(m).toContain("ON [α  β].K = [j  alias].K");
  });

  it("uses native SQL for every validated non-navigation projection without a JOIN", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT
        CASE WHEN K = 1 THEN 'one' ELSE 'other' END CaseValue,
        COALESCE(K, 0) Coalesced,
        LOWER(COALESCE(Name, 'N/A')) NestedValue,
        (K) ParenthesizedValue,
        'literal value' LiteralValue,
        ABS(K) AS ExplicitValue,
        c.K AS QualifiedValue,
        K
      FROM dbo.SourceTable AS c
      WHERE c.K > 0;
    `);
    const result = out[0].emit;
    expect(result.fidelity).toBe("real");
    expect(result.m).toContain("Value.NativeQuery");
    const expected = [
      "CASE WHEN K = 1 THEN 'one' ELSE 'other' END CaseValue",
      "COALESCE(K, 0) Coalesced",
      "LOWER(COALESCE(Name, 'N/A')) NestedValue",
      "(K) ParenthesizedValue",
      "'literal value' LiteralValue",
      "ABS(K) AS ExplicitValue",
      "c.K AS QualifiedValue",
      "FROM dbo.SourceTable AS c",
      "WHERE c.K > 0",
    ];
    for (const fragment of expected) {
      expect(result.m, fragment).toContain(fragment);
      expect(result.m.split(fragment)).toHaveLength(2);
    }
    expect(result.m).not.toContain("Table.SelectColumns");
  });

  it("keeps exact simple fields on navigation and decodes escaped delimiters", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT K AS RenamedK, [x]]y] AS EscapedName
      FROM dbo.SourceTable;
    `);
    const result = out[0].emit;
    expect(result.fidelity).toBe("real");
    expect(result.m).not.toContain("Value.NativeQuery");
    expect(result.m).toContain('Table.SelectColumns(Navigation, {"K", "x]y"})');
    expect(result.m).toContain('{"K", "RenamedK"}');
    expect(result.m).toContain('{"x]y", "EscapedName"}');
  });

  it("classifies quoted function-like names as columns and SQL literals as native expressions", () => {
    const physical = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT [f(K)] AS Metric, K FROM dbo.SourceTable;
    `).out[0].emit;
    expect(physical.fidelity).toBe("real");
    expect(physical.m).not.toContain("Value.NativeQuery");
    expect(physical.m).toContain('Table.SelectColumns(Navigation, {"f(K)", "K"})');

    const expressionOutput = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT *, NULL AS [Null Value],
        CURRENT_TIMESTAMP AS [Current Time], COALESCE(K, 0) AS [Coalesced]
      FROM dbo.SourceTable;
    `).out[0];
    const expressions = expressionOutput.emit;
    expect(expressions.fidelity).toBe("placeholder");
    expect(expressions.reason).toBe("sql_projection_unsupported");
    expect(expressionOutput.stmt.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "mixed_wildcard_projection" }),
    ]));
    expect(expressions.m).not.toContain("* AS");
  });

  it("preserves DISTINCT, aggregate, GROUP BY, HAVING, and ORDER BY text exactly", () => {
    const result = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT DISTINCT K, K + SUM(V) AS [Total Value]
      FROM dbo.SourceTable
      GROUP BY K
      HAVING SUM(V) > 0
      ORDER BY K;
    `).out[0].emit;
    expect(result.fidelity).toBe("real");
    expect(result.m).toContain("Value.NativeQuery");
    expect(result.m).toContain(
      "SELECT DISTINCT K, K + SUM(V) AS [Total Value]#(lf)      FROM dbo.SourceTable#(lf)      GROUP BY K#(lf)      HAVING SUM(V) > 0#(lf)      ORDER BY K",
    );
    const sumOnly = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT SUM(V) AS [Grand Total]
      FROM dbo.SourceTable GROUP BY Category;
    `).out[0].emit;
    expect(sumOnly.fidelity).toBe("real");
    expect(sumOnly.m).toContain(
      "SELECT SUM(V) AS [Grand Total]#(lf)      FROM dbo.SourceTable GROUP BY Category",
    );
    const top = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT TOP (5) K FROM dbo.SourceTable ORDER BY K;
    `).out[0].emit;
    expect(top.fidelity).toBe("real");
    expect(top.m).toContain("SELECT TOP (5) K FROM dbo.SourceTable ORDER BY K");
  });

  it("routes SQL-like connectors only through verified executable paths", () => {
    const odbc = emit(`
      LIB CONNECT TO 'ODBC Finance';
      T: SQL SELECT NULL AS MissingValue, K FROM T;
    `).out[0].emit;
    expect(odbc.fidelity).toBe("real");
    expect(odbc.m).toContain("Odbc.Query");
    expect(odbc.m).toContain("SELECT NULL AS MissingValue, K FROM T");
    expect(odbc.m).not.toContain("Navigation");

    for (const connection of ["PostgresProd", "MySqlProd", "OracleProd"]) {
      const result = emit(`
        LIB CONNECT TO '${connection}';
        T: SQL SELECT SUM(K) AS Total FROM T GROUP BY Category;
      `).out[0].emit;
      expect(result.fidelity, connection).not.toBe("real");
      expect(result.reason, connection).toMatch(
        /sql_connector_native_execution_unverified|sql_projection_expression_unsupported/,
      );
      expect(result.m, connection).not.toContain("Sql.Database");
      expect(result.m, connection).not.toContain("undefined");
    }
  });

  it("routes projection-wide navigation hazards to exact native SQL", () => {
    for (const query of [
      "SELECT K AS A, K AS B FROM dbo.T",
      "SELECT K AS V, V AS K FROM dbo.T",
      "SELECT a.K FROM dbo.T AS a",
    ]) {
      const result = emit(`LIB CONNECT TO 'OurSqlServer'; T: SQL ${query};`).out[0].emit;
      expect(result.fidelity, query).toBe("real");
      expect(result.m, query).toContain("Value.NativeQuery");
      expect(result.m, query).toContain(query);
      expect(result.m, query).not.toContain("Table.RenameColumns");
    }
  });

  it("fails closed for duplicate returned output names", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT K AS X, V AS X FROM dbo.T;
    `);
    expect(out[0].stmt.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_projection_output" }),
    ]));
    expect(out[0].emit.fidelity).toBe("placeholder");
    expect(out[0].emit.reason).toBe("sql_projection_unsupported");
  });

  it("round-trips native SQL through M text literals for SQL Server and ODBC", () => {
    const query = "SELECT CURRENT_USER AS U, 'C:\\Temp\\é #(lf) \"quoted\"\r\n\tfile' AS Note FROM dbo.T";
    for (const connection of ["OurSqlServer", "ODBC Finance"]) {
      const statements = parseLoadStatements(`LIB CONNECT TO '${connection}'; T: SQL ${query};`);
      const exact = statements[0].source.nativeQuery!;
      const literal = encodeMTextLiteral(exact);
      expect(decodeMTextLiteral(literal)).toBe(exact);
      expect(literal).toContain("C:\\Temp\\é");
      expect(literal).not.toContain("C:\\\\Temp");
      expect(literal).toContain("#(#)(lf)");
      expect(literal).toContain("#(cr)#(lf)#(tab)");
      const emitted = emitPowerQueryM(statements[0], createParameterRegistry());
      expect(emitted.m, connection).toContain(literal);
      expect(emitted.m, connection).not.toContain("undefined");
    }
    const registry = createParameterRegistry();
    registry.register({
      kind: "csv",
      filePath: "C:\\Data\\é #(lf)\r\n\t\"quoted\".csv",
      raw: "",
    });
    const expression = renderParameterExpressions(registry)[0].expression[0];
    const literal = expression.slice(0, expression.indexOf(" meta "));
    expect(decodeMTextLiteral(literal)).toBe("C:\\Data\\é #(lf)\r\n\t\"quoted\".csv");
  });

  it("selects exact dotted Qlik fields and materializes ordered literal columns", () => {
    const result = emit(`
      T: LOAD CURRENT_USER AS UserName, a.K, K,
        'C:\\Temp\\' AS Directory, 'O''Brien' AS Person,
        42 AS NumberValue, TRUE AS Yes, FALSE AS No, NULL AS Empty
      FROM [lib://Data/input.csv] (txt, embedded labels);
    `).out[0].emit;
    expect(result.fidelity).toBe("real");
    expect(result.m).toContain('Table.FromRecords(List.Transform(Table.ToRecords(Promoted)');
    expect(result.m).toContain('#"UserName" = Record.Field(row, "CURRENT_USER")');
    expect(result.m).toContain('#"a.K" = Record.Field(row, "a.K")');
    expect(result.m).toContain('#"Directory" = "C:\\Temp\\"');
    expect(result.m).toContain('#"Person" = "O\'Brien"');
    expect(result.m).toContain('#"NumberValue" = 42');
    expect(result.m).toContain('#"Yes" = true');
    expect(result.m).toContain('#"No" = false');
    expect(result.m).toContain('#"Empty" = null');
    expect(result.m).toContain(
      'type table [#"UserName" = any, #"a.K" = any, #"K" = any, #"Directory" = any, #"Person" = any, #"NumberValue" = any, #"Yes" = any, #"No" = any, #"Empty" = any]',
    );
  });

  it("reconstructs collision-prone Qlik outputs atomically and preserves empty schemas", () => {
    for (const [projection, expected] of [
      ["K AS OriginalK, 'literal' AS K", ['#"OriginalK" = Record.Field(row, "K")', '#"K" = "literal"']],
      ["K AS A, K AS B", ['#"A" = Record.Field(row, "K")', '#"B" = Record.Field(row, "K")']],
      ["K AS V, V AS K", ['#"V" = Record.Field(row, "K")', '#"K" = Record.Field(row, "V")']],
    ] as const) {
      const result = emit(`T: LOAD ${projection} FROM [lib://Data/input.csv] (txt, embedded labels);`).out[0].emit;
      expect(result.fidelity, projection).toBe("real");
      for (const fragment of expected) expect(result.m, projection).toContain(fragment);
      expect(result.m, projection).toContain("Table.FromRecords(List.Transform(Table.ToRecords(");
      expect(result.m, projection).toContain("type table [");
      expect(result.m, projection).not.toContain("Table.RenameColumns");
    }
  });

  it("fails closed instead of dropping an unsupported Qlik computed projection", () => {
    const result = emit(`
      T: LOAD K, If(K > 0, 'Y', 'N') AS Flag
      FROM [lib://Data/input.csv] (txt, embedded labels);
    `).out[0].emit;
    expect(result.fidelity).toBe("placeholder");
    expect(result.reason).toBe("qlik_projection_expression_unsupported:Flag");
    expect(result.m).not.toContain("Table.SelectColumns");
  });

  it("selects a dotted REST field as one exact record field", () => {
    const result = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://example.test/orders;";
      T: SQL SELECT a.K
      FROM JSON (wrap on) "root";
    `).out[0].emit;
    expect(result.fidelity).toBe("real");
    expect(result.m).toContain('Table.FromRecords(List.Transform(Table.ToRecords(AsTable)');
    expect(result.m).toContain('#"a.K" = Record.Field(row, "a.K")');
  });

  it("uses identical exact decoding for REST expansion and final projection", () => {
    const result = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://example.test/orders;";
      T: SQL SELECT " leading ", "a""b", [x]]y], [α.β]
      FROM JSON (wrap on) "root";
    `).out[0].emit;
    expect(result.fidelity).toBe("real");
    for (const name of [" leading ", 'a"b', "x]y", "α.β"]) {
      const encoded = encodeMTextLiteral(name);
      expect(result.m).toContain(encoded);
      expect(result.m).toContain(`Record.Field(row, ${encoded})`);
    }
  });

  it("never substitutes tableName when malformed metadata lacks a SQL source table", () => {
    const stmt = {
      tableName: "DifferentLabel",
      source: { kind: "sql_server" as const, schema: "dbo", raw: "" },
      fields: [{ alias: "K", source: "K", isComputed: false }],
      selectAll: false,
      isParseable: true,
      rawScript: "SQL SELECT K FROM dbo.[];",
    };
    const result = emitPowerQueryM(stmt, createParameterRegistry());
    expect(result.fidelity).toBe("placeholder");
    expect(result.reason).toContain("missing_sql_source_table");
    expect(result.m).not.toContain('Item="DifferentLabel"');
  });

  it("emits placeholder for unknown source kind even though parser flagged it parseable", () => {
    // Construct a parseable statement with kind=unknown directly — exercises
    // the emitter's switch-default path (truth-source bug regression).
    const stmt = {
      tableName: "T",
      source: { kind: "unknown" as const, raw: "" },
      fields: [],
      selectAll: false,
      isParseable: true,
      rawScript: "LOAD * FROM mystery;",
    };
    const reg = createParameterRegistry();
    const result = emitPowerQueryM(stmt, reg);
    expect(result.fidelity).toBe("placeholder");
    expect(result.reason).toMatch(/unknown_source_kind/);
  });
});

describe("emitPowerQueryM — Oracle / ODBC", () => {
  it("emits Oracle.Database for Oracle connection", () => {
    const { out } = emit(`
      LIB CONNECT TO 'OracleProd';
      SQL SELECT * FROM HR.EMPLOYEES;
    `);
    expect(out[0].emit.m).toContain("Oracle.Database");
    expect(out[0].emit.m).toContain("HR");
  });

  it("emits Odbc.Query with synthesized SQL for ODBC connection", () => {
    const { out } = emit(`
      LIB CONNECT TO 'LegacyODBC_DSN';
      SQL SELECT a, b FROM legacy.t WHERE c = 1;
    `);
    expect(out[0].emit.m).toContain("Odbc.Query");
    expect(out[0].emit.m).toMatch(/SELECT a, b FROM .*\.?t WHERE c = 1/);
  });
});

describe("emitPowerQueryM — file sources", () => {
  it("emits Csv.Document with delimiter and PromoteHeaders", () => {
    const { out, reg } = emit(`
      Orders:
      LOAD OrderID, CustomerID FROM [lib://Sales/orders.csv]
      (txt, codepage is 1252, embedded labels, delimiter is ',', msq);
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("Csv.Document(File.Contents");
    expect(e.m).toContain('Delimiter=","');
    expect(e.m).toContain("Table.PromoteHeaders");
    const params = reg.list().map((p) => p.name);
    expect(params.some((name) => /^P_orders_[0-9a-f]+_FilePath$/.test(name))).toBe(true);
  });

  it("emits Excel.Workbook with sheet navigation", () => {
    const { out } = emit(`
      Products:
      LOAD * FROM [lib://Excel/products.xlsx] (ooxml, embedded labels, table is Sheet1);
    `);
    expect(out[0].emit.m).toContain("Excel.Workbook");
    expect(out[0].emit.m).toContain('[Name="Sheet1"]');
    expect(out[0].emit.m).toContain("PromoteHeaders");
  });

  it("emits QVD as placeholder (no native PQ connector) bound to file-path parameter", () => {
    const { out, reg } = emit("LOAD * FROM [lib://QVDs/Orders.qvd] (qvd);");
    const e = out[0].emit;
    expect(e.fidelity).toBe("placeholder");
    expect(e.m).toContain("// QVD source");
    expect(e.reason).toBe("qvd_requires_upstream_conversion");
    expect(reg.list().some((p) => /^P_Orders_[0-9a-f]+_FilePath$/.test(p.name))).toBe(true);
  });
});

describe("emitPowerQueryM — placeholder fallback", () => {
  it("emits placeholder for RESIDENT load with original Qlik preserved", () => {
    const { out } = emit(`
      Tmp:
      LOAD CustomerID, Sum(Amount) as Total
      RESIDENT Orders
      GROUP BY CustomerID;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("placeholder");
    expect(e.m).toContain("TODO(analyst)");
    expect(e.m).toMatch(/\/\/\s+LOAD CustomerID/);
    expect(e.m).toMatch(/\/\/\s+RESIDENT Orders/);
    expect(e.parametersUsed).toEqual([]);
  });

  // Task #296 — well-formed INLINE is real M now; malformed stays placeholder.
  it("emits real Table.FromRows M for a well-formed INLINE table", () => {
    const { out } = emit(`
      L:
      LOAD * INLINE [
        Code, Label
        A, Apple
      ];
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("inline_table_literal");
    expect(e.m).toContain('Table.FromRows');
    expect(e.m).toContain('{"A", "Apple"}');
    expect(e.m).toContain('{"Code", "Label"}');
    expect(e.parametersUsed).toEqual([]);
  });

  it("emits placeholder for a malformed INLINE table (row wider than header)", () => {
    const { out } = emit(`
      L:
      LOAD * INLINE [
        Code
        A, Apple
      ];
    `);
    expect(out[0].emit.fidelity).toBe("placeholder");
    expect(out[0].emit.reason).toMatch(/inline_table_unsupported/);
  });

  // Task #296 — transform-load prefixes surface as explicit manual-review
  // blocks on every code path (not gated by v2). Before this they were
  // silently dropped (paren-arg forms) or mis-translated as plain loads
  // (paren-less GENERIC).
  it("emits manual_review with guidance for IntervalMatch LOAD (was silently dropped)", () => {
    const { out } = emit(`
      INNER JOIN IntervalMatch(EventDate)
      LOAD IntervalStart, IntervalEnd RESIDENT Intervals;
    `);
    expect(out).toHaveLength(1);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("intervalmatch_load_unsupported");
    expect(e.m).toContain("MANUAL REVIEW REQUIRED");
    expect(e.m).toContain("docs/conversion-engine.md");
    // Original statement preserved as provenance comments.
    expect(e.m).toMatch(/\/\/.*IntervalMatch\(EventDate\)/);
    expect(e.parametersUsed).toEqual([]);
  });

  it("emits manual_review for CROSSTABLE with the unpivot recipe", () => {
    const { out } = emit(`
      Sales:
      CROSSTABLE(Month, Amount, 2)
      LOAD Region, Product, Jan, Feb FROM [lib://X/sales.csv] (txt);
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("crosstable_load_unsupported");
    expect(e.m).toContain("Table.UnpivotOtherColumns");
  });

  it("emits manual_review for paren-less GENERIC LOAD (was mis-translated as a plain load)", () => {
    const { out } = emit(`
      GENERIC LOAD Key, Attr, Value FROM [lib://X/attrs.csv] (txt);
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("generic_load_unsupported");
    expect(e.m).toContain("Table.Pivot");
  });
});

describe("renderParameterExpressions", () => {
  it("renders one M parameter expression per registered parameter", () => {
    const { reg } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT * FROM dbo.A;
    `);
    const exprs = renderParameterExpressions(reg);
    expect(exprs).toHaveLength(2);
    for (const x of exprs) {
      expect(x.kind).toBe("m");
      expect(x.expression[0]).toContain("IsParameterQuery=true");
    }
  });

  it("returns empty array when no parameters were registered", () => {
    const reg = createParameterRegistry();
    expect(renderParameterExpressions(reg)).toEqual([]);
  });
});

describe("emitPowerQueryM — SharePoint", () => {
  it("strips lib:// prefix and matches on [Name] + [Folder Path]", () => {
    const { out } = emit(
      `Employees:\nLOAD EmployeeId, Name FROM [lib://SharePoint_HR/HR/Reports/employees.xlsx] (ooxml, embedded labels);`,
    );
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("SharePoint.Files(");
    expect(e.m).toContain('[Name] = "employees.xlsx"');
    expect(e.m).toContain('Text.EndsWith([Folder Path], "HR/Reports/")');
    expect(e.m).not.toContain('"lib://');
    expect(e.m).toContain("Filtered{0}[Content]");
    expect(e.m).toContain("Excel.Workbook(Content");
  });

  it("omits Folder Path filter when only a file name is supplied", () => {
    const { out } = emit(
      `Top:\nLOAD * FROM [lib://SharePoint_Root/sheet.xlsx] (ooxml, embedded labels);`,
    );
    const e = out[0].emit;
    expect(e.m).toContain('[Name] = "sheet.xlsx"');
    expect(e.m).not.toContain("[Folder Path]");
  });
});

describe("emitPowerQueryM — Task #84 V2 (PBIX_SCRIPT_V2)", () => {
  function emitV2(script: string) {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(script);
    return stmts.map((s) => ({ stmt: s, emit: emitPowerQueryM(s, reg, undefined, { v2: true }) }));
  }

  function emitV2WithContext(script: string) {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(script);
    const context = buildExternalQueryContext(stmts);
    return stmts.map((stmt) => emitPowerQueryM(stmt, reg, undefined, {
      v2: true,
      externalQueryNameCounts: context.nameCounts,
      externalQueryDependencyIssues: context.dependencyIssues,
    }));
  }

  it("RESIDENT — emits #\"<Upstream>\" reference + WHERE folded to Table.SelectRows", () => {
    const out = emitV2(`
      Filtered:
      LOAD CustomerID, Total
      RESIDENT Orders
      WHERE Total > 100;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toContain("resident_reference");
    expect(e.m).toContain('Source = Record.Field(#shared, "Orders")');
    expect(e.m).toContain("Table.SelectRows");
    expect(e.m).toContain("[Total] > 100");
  });

  it("MAPPING LOAD — emits 2-column helper M with NestedJoin USAGE annotation", () => {
    const out = emitV2(`
      ProductMap:
      MAPPING LOAD ProductCode, ProductName FROM [lib://X/products.csv] (txt, embedded labels);
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("mapping_helper");
    expect(e.m).toContain("MAPPING LOAD helper");
    expect(e.m).toContain("Table.NestedJoin");
    expect(e.m).toContain('Record.Field(#shared, "ProductMap")');
    expect(e.m).toContain('"ProductCode"');
    expect(e.m).toContain('"ProductName"');
    expect(e.m).toContain("Csv.Document(");
  });

  it("MAPPING LOAD — rejects arity != 2 with mapping_arity_invalid", () => {
    const out = emitV2(`
      Bad:
      MAPPING LOAD A, B, C FROM [lib://X/file.csv] (txt, embedded labels);
    `);
    expect(out[0].emit.fidelity).toBe("placeholder");
    expect(out[0].emit.reason).toMatch(/mapping_arity_invalid/);
  });

  it("CONCATENATE — emits a real Table.Combine step + annotates target", () => {
    const out = emitV2(`
      LIB CONNECT TO 'OurSqlServer';
      CONCATENATE (Sales) SQL SELECT * FROM dbo.SalesArchive;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("CONCATENATE INTO Sales");
    expect(e.m).toContain("Sql.Database(");
    // Real executable Table.Combine step (not just a comment).
    expect(e.m).toMatch(/^\s*,\s*Combined\s*=\s*Table\.Combine\(\{Record\.Field\(#shared, "Sales"\),\s*\w+\}\)/m);
    // Closing `in` returns the combined step, not the bare upstream.
    expect(e.m).toMatch(/in\s+Combined\s*$/);
  });

  it("RESIDENT — untranslatable WHERE degrades to manual_review (no silent unfiltered shipping)", () => {
    // NOTE: `Match(...)` used to be the untranslatable fixture here — it is
    // translatable as of Task #20, so a nested-function predicate now plays
    // that role.
    const out = emitV2(`
      Tmp:
      LOAD CustomerID, Total RESIDENT Orders WHERE len(trim(Region)) > 0;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("resident_where_unsupported");
    expect(e.m).toContain("MANUAL REVIEW REQUIRED");
    expect(e.m).toContain("len(trim(Region");
  });

  it("RESIDENT — match() WHERE now folds to a real List.Contains filter (Task #20)", () => {
    const out = emitV2(`
      Tmp:
      LOAD CustomerID, Total RESIDENT Orders WHERE Match(Region, 'A','B','C');
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toContain("resident_reference");
    expect(e.m).toContain('List.Contains({"A", "B", "C"}, [Region])');
    expect(e.m).not.toContain("MANUAL REVIEW REQUIRED");
  });

  it("CONCATENATE — implicit annotation when no explicit target", () => {
    const out = emitV2(`
      LIB CONNECT TO 'OurSqlServer';
      CONCATENATE SQL SELECT * FROM dbo.SalesArchive;
    `);
    expect(out[0].emit.m).toContain("CONCATENATE (implicit)");
    expect(out[0].emit.fidelity).toBe("manual_review");
    expect(out[0].emit.reason).toContain("implicit_concatenation_unmaterialized");
  });

  it("PRECEDING LOAD — folds outer renames over inner source", () => {
    // Qlik PRECEDING LOAD is a single statement — outer LOAD has no
    // FROM, the inner LOAD/SELECT directly follows (no separator semicolon).
    const out = emitV2(`
      Renamed:
      LOAD CustomerID, OrderTotal as Total
      LOAD CustomerID, OrderTotal FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("preceding_folded");
    expect(e.m).toContain("Csv.Document(");
    expect(e.m).toContain("PrecedingProjected = Table.FromRecords");
    expect(e.m).toContain('#"Total" = Record.Field(row, "OrderTotal")');
  });

  it("PRECEDING LOAD — fails closed for unsupported computed outer fields", () => {
    const out = emitV2(`
      Calc:
      LOAD CustomerID, OrderTotal * 0.1 as Tax
      LOAD CustomerID, OrderTotal FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    expect(out[0].emit.fidelity).toBe("placeholder");
    expect(out[0].emit.reason).toBe("qlik_projection_expression_unsupported:Tax");
    expect(out[0].emit.m).toContain("OrderTotal * 0.1");
  });

  it("PRECEDING LOAD — applies direct and literal outer outputs atomically", () => {
    const out = emitV2(`
      Final:
      LOAD K AS OriginalK, 'fixed' AS K
      LOAD K FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    expect(out[0].emit.fidelity).toBe("real");
    expect(out[0].emit.m).toContain(
      '#"OriginalK" = Record.Field(row, "K"), #"K" = "fixed"',
    );
    expect(out[0].emit.m).toContain("PrecedingProjected = Table.FromRecords");
  });

  it("RESIDENT — fails closed when a requested computed output is unsupported", () => {
    const out = emitV2("Added: LOAD K, K + 1 AS Added RESIDENT Base;");
    expect(out[0].emit.fidelity).toBe("placeholder");
    expect(out[0].emit.reason).toBe("qlik_projection_expression_unsupported:Added");
  });

  it("composes preceding over RESIDENT before explicit CONCATENATE", () => {
    const [result] = emitV2(`
      CONCATENATE (Target)
      LOAD Renamed, 'outer' AS Marker
      LOAD K AS Renamed RESIDENT Base;
    `);
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain('Source = Record.Field(#shared, "Base")');
    expect(result.emit.m).toContain('#"Renamed" = Record.Field(row, "K")');
    expect(result.emit.m).toContain('#"Marker" = "outer"');
    expect(result.emit.m.indexOf("PrecedingProjected")).toBeLessThan(result.emit.m.indexOf("Combined = Table.Combine"));
    expect(result.emit.m).toContain('Table.Combine({Record.Field(#shared, "Target"), PrecedingProjected})');
  });

  it("preserves every nested preceding layer in inner-to-outer order", () => {
    const [result] = emitV2(`
      Final:
      LOAD FinalName, 'outer' AS Marker
      LOAD MidName AS FinalName
      LOAD K AS MidName FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain('#"MidName" = Record.Field(row, "K")');
    expect(result.emit.m).toContain('#"FinalName" = Record.Field(row, "MidName")');
    expect(result.emit.m).toContain('#"Marker" = "outer"');
    expect(result.emit.m).toContain("PrecedingProjected2");
  });

  it("fails closed for an unsupported nested layer without reading its nonexistent output", () => {
    const [result] = emitV2(`
      Final:
      LOAD Added AS Final
      LOAD K + 1 AS Added
      LOAD K FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    expect(result.emit.fidelity).toBe("placeholder");
    expect(result.emit.reason).toContain("nested_preceding_load_unsupported");
    expect(result.emit.m).not.toContain('Record.Field(row, "Added")');
  });

  it("applies CONCATENATE after a preceding projection", () => {
    const [result] = emitV2(`
      CONCATENATE (Target)
      LOAD K AS FinalK
      LOAD K FROM [lib://X/orders.csv] (txt, embedded labels);
    `);
    expect(result.emit.m).toContain('#"FinalK" = Record.Field(row, "K")');
    expect(result.emit.m).toContain('Table.Combine({Record.Field(#shared, "Target"), PrecedingProjected})');
  });

  it("applies CONCATENATE after a RESIDENT load", () => {
    const [result] = emitV2(
      "CONCATENATE (Target) LOAD K RESIDENT Base;",
    );
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain('Source = Record.Field(#shared, "Base")');
    expect(result.emit.m).toContain('Table.Combine({Record.Field(#shared, "Target"), Projected})');
  });

  it.each([
    "Source",
    "Projected",
    "PrecedingProjected",
    "PrecedingProjected1",
    "PrecedingProjected2",
    "Combined",
    "Filtered",
    "Typed",
    'Δ space #("quoted")',
  ])("resolves collision-prone RESIDENT query name %s only through #shared", (name) => {
    const [result] = emitV2(`T: LOAD K RESIDENT [${name}];`);
    const encoded = encodeMTextLiteral(name);
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain(`Source = Record.Field(#shared, ${encoded})`);
    expect(result.emit.m).not.toContain(`Source = #"${name}"`);
  });

  it.each([
    "Source",
    "Projected",
    "PrecedingProjected",
    "PrecedingProjected1",
    "PrecedingProjected2",
    "Combined",
    "Filtered",
    "Typed",
  ])("resolves collision-prone CONCATENATE target %s only through #shared", (name) => {
    const [result] = emitV2(
      `Append: CONCATENATE ([${name}]) LOAD K FROM [lib://X/input.csv] (txt, embedded labels);`,
    );
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain(
      `Table.Combine({Record.Field(#shared, ${encodeMTextLiteral(name)}), Projected})`,
    );
  });

  it("keeps nested preceding locals distinct from an identically named external target", () => {
    const [result] = emitV2(`
      Append:
      CONCATENATE ([PrecedingProjected2])
      LOAD B AS C
      LOAD A AS B
      LOAD K AS A FROM [lib://X/input.csv] (txt, embedded labels);
    `);
    expect(result.emit.fidelity).toBe("real");
    expect(result.emit.m).toContain(
      'Table.Combine({Record.Field(#shared, "PrecedingProjected2"), PrecedingProjected2})',
    );
  });

  it("fails closed for explicit RESIDENT and CONCATENATE self references", () => {
    const resident = emitV2("Source: LOAD K RESIDENT Source;")[0].emit;
    expect(resident.fidelity).toBe("placeholder");
    expect(resident.reason).toBe("resident_external_query_self_reference");

    const concat = emitV2(
      "Combined: CONCATENATE (Combined) LOAD K FROM [lib://X/input.csv] (txt, embedded labels);",
    )[0].emit;
    expect(concat.fidelity).toBe("manual_review");
    expect(concat.reason).toContain("concatenate_external_query_self_reference");
    expect(concat.m).not.toContain("Combined = Table.Combine");
  });

  it.each([
    [
      "two-node",
      "A: NOCONCATENATE LOAD KA RESIDENT B; B: NOCONCATENATE LOAD KB RESIDENT A;",
      ["A", "B"],
    ],
    [
      "three-node",
      "A: NOCONCATENATE LOAD KA RESIDENT B; B: NOCONCATENATE LOAD KB RESIDENT C; C: NOCONCATENATE LOAD KC RESIDENT A;",
      ["A", "B", "C"],
    ],
  ])("fails closed for %s RESIDENT dependency cycles", (_label, script, names) => {
    const results = emitV2WithContext(script);
    expect(results).toHaveLength(names.length);
    for (const result of results) {
      expect(result.fidelity).toBe("placeholder");
      expect(result.reason).toBe("resident_dependency_cycle");
      expect(result.m).not.toContain("Record.Field(#shared");
    }
  });

  it("keeps a unique acyclic RESIDENT chain real", () => {
    const results = emitV2WithContext(`
      Root: LOAD K FROM [lib://X/input.csv] (txt, embedded labels);
      Mid: NOCONCATENATE LOAD M RESIDENT Root;
      Leaf: NOCONCATENATE LOAD L RESIDENT Mid;
    `);
    expect(results.map((result) => result.fidelity)).toEqual(["real", "real", "real"]);
    expect(results[1].m).toContain('Record.Field(#shared, "Root")');
    expect(results[2].m).toContain('Record.Field(#shared, "Mid")');
  });

  it("blocks an embedded CONCATENATE incoming read of its target prior state", () => {
    const results = emitV2WithContext(`
      A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD K RESIDENT A;
    `);
    expect(results.every((result) => result.fidelity === "placeholder")).toBe(true);
    expect(results.every((result) =>
      result.reason === "concat_prior_state_dependency_unsupported"
    )).toBe(true);
    expect(results.every((result) => !result.m.includes('Record.Field(#shared, "A")'))).toBe(true);
  });

  it("blocks an effective target cycle contributed by embedded CONCATENATE", () => {
    const results = emitV2WithContext(`
      A: LOAD KA FROM [lib://X/a.csv] (txt, embedded labels);
      B: NOCONCATENATE LOAD KB RESIDENT A;
      CONCATENATE (A) LOAD KC RESIDENT B;
    `);
    expect(results.every((result) => result.fidelity === "placeholder")).toBe(true);
    expect(results.every((result) =>
      result.reason === "effective_partition_dependency_cycle"
    )).toBe(true);
    expect(results.every((result) => !result.m.includes("Record.Field(#shared"))).toBe(true);
  });

  it("keeps an independent embedded CONCATENATE dependency supported", () => {
    const results = emitV2WithContext(`
      B: LOAD KB FROM [lib://X/b.csv] (txt, embedded labels);
      A: NOCONCATENATE LOAD KA FROM [lib://X/a.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD KC RESIDENT B;
    `);
    expect(results.map((result) => result.fidelity)).toEqual(["real", "real", "real"]);
    expect(results[2].m).toContain('Record.Field(#shared, "B")');
  });

  it("fails a RESIDENT consumer closed when its source is mutated later", () => {
    const results = emitV2WithContext(`
      A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
      B: NOCONCATENATE LOAD K AS BK RESIDENT A;
      CONCATENATE (A) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
    `);
    expect(results[0].fidelity).toBe("real");
    expect(results[1]).toEqual(expect.objectContaining({
      fidelity: "placeholder",
      reason: "resident_snapshot_changed_after_read",
    }));
    expect(results[1].m).not.toContain("Record.Field(#shared");
  });

  it("detects automatic, repeated, embedded, and indirect snapshot invalidation", () => {
    const automatic = emitV2WithContext(`
      A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
      B: NOCONCATENATE LOAD K AS BK RESIDENT A;
      C: LOAD K FROM [lib://Data/c.csv] (txt, embedded labels);
    `);
    expect(automatic[1].reason).toBe("resident_snapshot_changed_after_read");

    const repeatedAndIndirect = emitV2WithContext(`
      A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
      B: NOCONCATENATE LOAD K AS BK RESIDENT A;
      C: NOCONCATENATE LOAD BK AS CK RESIDENT B;
      CONCATENATE (A) LOAD K FROM [lib://Data/x.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD K FROM [lib://Data/y.csv] (txt, embedded labels);
    `);
    expect(repeatedAndIndirect[1].reason).toBe("resident_snapshot_changed_after_read");
    expect(repeatedAndIndirect[2].reason).toBe("resident_snapshot_changed_after_read");

    const embedded = emitV2WithContext(`
      B: LOAD K FROM [lib://Data/b.csv] (txt, embedded labels);
      A: NOCONCATENATE LOAD AKey FROM [lib://Data/a.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD K RESIDENT B;
      CONCATENATE (B) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
    `);
    expect(embedded[1].reason).toBe("resident_snapshot_changed_after_read");
    expect(embedded[2].reason).toBe("resident_snapshot_changed_after_read");
  });

  it("keeps a RESIDENT read after the final mutation real", () => {
    const results = emitV2WithContext(`
      A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
      CONCATENATE (A) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
      B: NOCONCATENATE LOAD K AS BK RESIDENT A;
    `);
    expect(results[2].fidelity).toBe("real");
    expect(results[2].m).toContain('Record.Field(#shared, "A")');
  });

  it("keys file parameters by exact full path without sanitized aliases", () => {
    const registry = createParameterRegistry();
    const statements = parseLoadStatements(`
      First: LOAD K FROM [lib://Data/first.csv] (txt, embedded labels);
      Later: NOCONCATENATE LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
      Again: NOCONCATENATE LOAD K FROM [lib://Data/first.csv] (txt, embedded labels);
      Collision: NOCONCATENATE LOAD K FROM [lib://Data/a-b.csv] (txt, embedded labels);
      Collision2: NOCONCATENATE LOAD K FROM [lib://Data/a_b.csv] (txt, embedded labels);
    `);
    const emitted = statements.map((statement) =>
      emitPowerQueryM(statement, registry, undefined, { v2: true })
    );
    const paths = registry.list().filter((parameter) =>
      parameter.name.endsWith("_FilePath")
    );
    expect(paths.map((parameter) => parameter.defaultValue)).toEqual(expect.arrayContaining([
      "lib://Data/first.csv",
      "lib://Data/later.csv",
      "lib://Data/a-b.csv",
      "lib://Data/a_b.csv",
    ]));
    expect(paths).toHaveLength(4);
    expect(emitted[0].m.match(/P_[A-Za-z0-9_]+_FilePath/)?.[0])
      .toBe(emitted[2].m.match(/P_[A-Za-z0-9_]+_FilePath/)?.[0]);
    expect(emitted[0].m.match(/P_[A-Za-z0-9_]+_FilePath/)?.[0])
      .not.toBe(emitted[1].m.match(/P_[A-Za-z0-9_]+_FilePath/)?.[0]);
  });

  it("does not upgrade an inner manual-review REST POST through preceding projection", () => {
    const [result] = emitV2(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://example.test/data;method=POST;";
      Final:
      LOAD K AS FinalK
      SQL SELECT K FROM JSON (wrap on) "root";
    `);
    expect(result.emit.fidelity).toBe("manual_review");
    expect(result.emit.reason).toContain("rest_method_not_get");
    expect(result.emit.reason).toContain("preceding_folded");
    expect(result.emit.m).toContain("MANUAL REVIEW REQUIRED");
  });

  it("does not upgrade an untranslated inner REST WHERE through preceding projection", () => {
    const [result] = emitV2(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://example.test/data;";
      Final:
      LOAD K AS FinalK
      SQL SELECT K FROM JSON (wrap on) "root" WHERE len(trim(FilterOnly)) > 0;
    `);
    expect(result.emit.fidelity).toBe("manual_review");
    expect(result.emit.reason).toContain("rest_where_clause");
    expect(result.emit.reason).toContain("preceding_folded");
  });

  it("does not upgrade a mapping helper whose inner connector is a placeholder", () => {
    const [result] = emitV2(`
      LIB CONNECT TO 'Postgres';
      Map:
      MAPPING LOAD K, V
      SQL SELECT K, V FROM public.map_values;
    `);
    expect(result.emit.fidelity).toBe("placeholder");
    expect(result.emit.reason).toContain("sql_connector_native_execution_unverified:postgres");
    expect(result.emit.reason).toContain("mapping_helper");
  });

  it("BINARY — ships manual_review block (no Power BI equivalent)", () => {
    const out = emitV2(`BINARY [lib://Apps/upstream.qvf];`);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("binary_load_manual_review");
    expect(e.m).toContain("MANUAL REVIEW REQUIRED");
    expect(e.m).toContain("BINARY");
    expect(e.m).toContain("upstream.qvf");
  });

  it("V2 off (default) — RESIDENT still emits legacy placeholder", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(`
      Tmp:
      LOAD CustomerID RESIDENT Orders;
    `);
    const e = emitPowerQueryM(stmts[0], reg);
    expect(e.fidelity).toBe("placeholder");
    expect(e.m).toContain("TODO(analyst)");
  });
});

describe("isDbSource", () => {
  it("returns true for SQL kinds and false for files", () => {
    expect(isDbSource("sql_server")).toBe(true);
    expect(isDbSource("oracle")).toBe(true);
    expect(isDbSource("odbc")).toBe(true);
    expect(isDbSource("csv")).toBe(false);
    expect(isDbSource("excel")).toBe(false);
    expect(isDbSource("qvd")).toBe(false);
  });
});

describe("emitPowerQueryM — KEEP-qualified transform prefixes (review fix)", () => {
  it("emits manual_review for LEFT KEEP IntervalMatch instead of dropping it", () => {
    const { out } = emit(`
      LEFT KEEP IntervalMatch(EventDate)
      LOAD IntervalStart, IntervalEnd RESIDENT Intervals;
    `);
    expect(out).toHaveLength(1);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("intervalmatch_load_unsupported");
    expect(e.m).toContain("MANUAL REVIEW REQUIRED");
    expect(e.m).toMatch(/\/\/.*IntervalMatch\(EventDate\)/);
  });

  it("emits manual_review for INNER KEEP (Dim) CrossTable", () => {
    const { out } = emit(`
      INNER KEEP (Dim) CrossTable(Attr, Val, 2)
      LOAD Region, Product, Jan, Feb FROM [lib://X/sales.csv] (txt);
    `);
    expect(out).toHaveLength(1);
    expect(out[0].emit.fidelity).toBe("manual_review");
    expect(out[0].emit.reason).toBe("crosstable_load_unsupported");
  });
});

describe("translateWhereToM — Task #20 grammar", () => {
  const t = (w: string) => translateWhereToM(w, "T");

  it("comparisons, identifiers, literals", () => {
    expect(t("x > 0")).toBe("Table.SelectRows(T, each [x] > 0)");
    expect(t("Amount >= -3.5")).toBe("Table.SelectRows(T, each [Amount] >= -3.5)");
    expect(t("Note = 'it''s'")).toBe("Table.SelectRows(T, each [Note] = \"it's\")");
    expect(t("Note = 'say \"hi\"'")).toBe('Table.SelectRows(T, each [Note] = "say ""hi""")');
  });

  it("round-trips translated WHERE text through the shared M encoder", () => {
    const value = "#(lf) C:\\Temp\\é \"quoted\"\r\n\tend";
    const qlikLiteral = value.replace(/'/g, "''");
    const translated = t(`Name = '${qlikLiteral}'`)!;
    const literal = translated.slice(translated.indexOf(" = ") + 3, -1);
    expect(decodeMTextLiteral(literal)).toBe(value);
    expect(literal).toContain("#(#)(lf)");
    expect(literal).toContain("C:\\Temp");
    expect(literal).toContain("#(cr)#(lf)#(tab)");
  });

  it("`<>` carries a null guard (M total inequality would keep null rows SQL/Qlik exclude)", () => {
    expect(t("[Field Name] <> 'x'")).toBe(
      'Table.SelectRows(T, each ([Field Name] <> null and [Field Name] <> "x"))',
    );
    expect(t('"Quoted Field" != 5')).toBe(
      "Table.SelectRows(T, each ([Quoted Field] <> null and [Quoted Field] <> 5))",
    );
    // Inside compound chains the guard stays term-local.
    expect(t("Status <> 'X' AND Amount > 0")).toBe(
      'Table.SelectRows(T, each ([Status] <> null and [Status] <> "X") and [Amount] > 0)',
    );
  });

  it("rejects `= NULL` / `<> NULL` comparisons (never match a row in SQL/Qlik; M would flip to IS [NOT] NULL)", () => {
    expect(t("A = NULL")).toBeNull();
    expect(t("A <> NULL")).toBeNull();
  });

  it("AND/OR chains stay flat; source parens preserved (and>or precedence identical in M)", () => {
    expect(t("A = 1 OR B = 2 OR C = 3")).toBe("Table.SelectRows(T, each [A] = 1 or [B] = 2 or [C] = 3)");
    expect(t("(A = 1 OR B = 2) AND C = 3")).toBe("Table.SelectRows(T, each ([A] = 1 or [B] = 2) and [C] = 3)");
    expect(t("A = 1 AND B = 2 OR C = 3")).toBe("Table.SelectRows(T, each [A] = 1 and [B] = 2 or [C] = 3)");
  });

  it("NOT over a single term: null-guarded + parenthesized (M `not` binds tighter than `=`)", () => {
    expect(t("NOT Status = 'X'")).toBe(
      'Table.SelectRows(T, each ([Status] <> null and not ([Status] = "X")))',
    );
    expect(t("NOT (Status = 'X')")).toBe(
      'Table.SelectRows(T, each ([Status] <> null and not ([Status] = "X")))',
    );
    expect(t("NOT match(Region, 'A')")).toBe(
      'Table.SelectRows(T, each ([Region] <> null and not (List.Contains({"A"}, [Region]))))',
    );
    // Null tests negate exactly under M's total equality — no guard.
    expect(t("NOT (Amount IS NULL)")).toBe("Table.SelectRows(T, each not ([Amount] = null))");
  });

  it("rejects NOT over compound groups / double negation (cannot be null-guarded locally)", () => {
    // M's `=` returns hard `false` for nulls, so `not (A = 1 or B = 2)` would
    // include null rows that SQL/Qlik three-valued logic excludes.
    expect(t("NOT (A = 1 OR B = 2)")).toBeNull();
    expect(t("NOT (Code NOT IN (1, 2))")).toBeNull();
    expect(t("NOT NOT A = 1")).toBeNull();
  });

  it("IS NULL / IS NOT NULL (M equality is total, so `= null` is safe)", () => {
    expect(t("Amount IS NULL")).toBe("Table.SelectRows(T, each [Amount] = null)");
    expect(t("Amount is not null")).toBe("Table.SelectRows(T, each [Amount] <> null)");
  });

  it("IN → List.Contains; NOT IN adds the null guard (SQL NOT IN excludes null rows)", () => {
    expect(t("Region IN ('US', 'CA')")).toBe('Table.SelectRows(T, each List.Contains({"US", "CA"}, [Region]))');
    expect(t("Code NOT IN (1, 2, 3)")).toBe(
      "Table.SelectRows(T, each ([Code] <> null and not List.Contains({1, 2, 3}, [Code])))",
    );
  });

  it("match() is case-sensitive, mixmatch() ordinal-ignore-case (text literals only)", () => {
    expect(t("match(Region, 'A', 'B')")).toBe('Table.SelectRows(T, each List.Contains({"A", "B"}, [Region]))');
    expect(t("MixMatch(Region, 'us', 'ca')")).toBe(
      'Table.SelectRows(T, each List.Contains({"us", "ca"}, [Region], Comparer.OrdinalIgnoreCase))',
    );
    expect(t("mixmatch(Region, 1, 2)")).toBeNull();
  });

  it("wildmatch() is rejected; `*` in match/mixmatch literals is LITERAL (Qlik wildcards live in wildmatch only)", () => {
    // wildmatch tokenizes as a plain ident — no term rule accepts `ident(`.
    expect(t("wildmatch(Code, 'AB*')")).toBeNull();
    // Qlik match/mixmatch compare exactly; a star is just a character. The
    // translation must preserve it as a literal, not expand it.
    expect(t("mixmatch(Code, 'AB*')")).toBe(
      'Table.SelectRows(T, each List.Contains({"AB*"}, [Code], Comparer.OrdinalIgnoreCase))',
    );
  });

  it("rejects NULL inside IN/match lists (SQL `IN (NULL)` never matches; M List.Contains WOULD)", () => {
    expect(t("Region IN ('US', NULL)")).toBeNull();
    expect(t("match(Region, NULL)")).toBeNull();
  });

  it("rejects what it cannot preserve: LIKE, BETWEEN, functions, arithmetic, $(), trailing junk", () => {
    expect(t("Name LIKE 'A%'")).toBeNull();
    expect(t("x BETWEEN 1 AND 10")).toBeNull();
    expect(t("len(trim(x)) > 0")).toBeNull();
    expect(t("Year(Date) = 2024")).toBeNull();
    expect(t("Amount + 1 > 2")).toBeNull();
    expect(t("x = $(vThreshold)")).toBeNull();
    expect(t("x > 0 extra")).toBeNull();
    expect(t("")).toBeNull();
  });
});

describe("emitPowerQueryM — Task #20 WHERE preservation", () => {
  it("executes the exact SQL so predicates may reference un-projected columns", () => {
    // Qlik evaluates WHERE against the SOURCE table (pre-alias, pre-projection):
    // `b` below is filtered on but never loaded. Filtering after
    // Table.SelectColumns would throw a missing-field error at refresh.
    const { out } = emit(`
      LIB CONNECT TO 'OurSqlServer';
      SQL SELECT a FROM dbo.t WHERE b > 0;
    `);
    const m = out[0].emit.m;
    expect(m).toContain("Value.NativeQuery");
    expect(m).toContain("SELECT a FROM dbo.t WHERE b > 0");
    expect(out[0].emit.fidelity).toBe("real");
  });
});

describe("emitPowerQueryM — fabric_warehouse registry binding", () => {
  function emitQvd(script: string, lookup: QvdRegistryLookup) {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(script);
    return {
      reg,
      out: stmts.map((s) => ({ stmt: s, emit: emitPowerQueryM(s, reg, lookup) })),
    };
  }

  const navLookup: QvdRegistryLookup = () =>
    ({
      upstreamKind: "fabric_warehouse",
      upstreamConfig: {
        server: "abc123.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "EncounterFacts",
      },
    }) as QvdRegistryHit;

  const queryLookup: QvdRegistryLookup = () =>
    ({
      upstreamKind: "fabric_warehouse",
      upstreamConfig: { server: "abc.fabric", database: "WH", query: "SELECT * FROM gold.Enc" },
    }) as QvdRegistryHit;

  it("applies exact Qlik projection semantics to registry-backed QVD queries", () => {
    const { out } = emitQvd(
      "E: LOAD CURRENT_USER AS UserName, a.K, K FROM [lib://DataFiles/encounter_facts.qvd] (qvd);",
      queryLookup,
    );
    expect(out[0].emit.fidelity).toBe("real");
    expect(out[0].emit.m).toContain('#"UserName" = Record.Field(row, "CURRENT_USER")');
    expect(out[0].emit.m).toContain('#"a.K" = Record.Field(row, "a.K")');
    expect(out[0].emit.m).toContain('#"K" = Record.Field(row, "K")');
  });

  it("binds via Sql.Database (TDS endpoint) with Fabric/Entra comments ahead of `let`", () => {
    const { out, reg } = emitQvd(
      "E:\nLOAD * FROM [lib://DataFiles/encounter_facts.qvd] (qvd);",
      navLookup,
    );
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("qvd_registry_fabric_warehouse");
    // Endpoint + warehouse are SHARED parameters, not inline literals —
    // re-pointing the whole report is one parameter edit.
    expect(e.m).toContain(
      'Sql.Database(#"P_abc123_datawarehouse_fabric_microsoft_com_Server", #"P_abc123_datawarehouse_fabric_microsoft_com_GoldWH_Database")',
    );
    expect(e.m).toContain('Schema="dbo"');
    expect(e.m).toContain("Microsoft Fabric Warehouse");
    expect(e.m).toContain("Microsoft Entra ID");
    expect(e.m.indexOf("Microsoft Fabric Warehouse")).toBeLessThan(e.m.indexOf("\nlet"));
    const params = reg.list();
    const server = params.find(
      (p) => p.name === "P_abc123_datawarehouse_fabric_microsoft_com_Server",
    );
    expect(server?.defaultValue).toBe("abc123.datawarehouse.fabric.microsoft.com");
    expect(server?.description).toContain("Fabric workspace SQL endpoint");
    expect(
      params.find(
        (p) => p.name === "P_abc123_datawarehouse_fabric_microsoft_com_GoldWH_Database",
      )?.defaultValue,
    ).toBe("GoldWH");
    // No dead file-path parameter for a registry-bound QVD.
    expect(params.map((p) => p.name)).toHaveLength(2);
  });

  it("registry query override + translatable WHERE → Filtered ON TOP of the override query", () => {
    const { out } = emitQvd(
      "E:\nLOAD * FROM [lib://DataFiles/enc.qvd] (qvd) WHERE Status = 'Final';",
      queryLookup,
    );
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("qvd_registry_fabric_warehouse");
    expect(e.m).toContain("Value.NativeQuery(");
    expect(e.m).toContain('Filtered = Table.SelectRows(Query, each [Status] = "Final")');
  });

  it("registry query override + untranslatable WHERE → manual_review + TODO (no silent widening)", () => {
    const { out } = emitQvd(
      "E:\nLOAD * FROM [lib://DataFiles/enc.qvd] (qvd) WHERE len(x) > 0;",
      queryLookup,
    );
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("where_untranslated");
    expect(e.m).toContain("Original WHERE: len(x) > 0");
    expect(e.m).toContain("rows are UNFILTERED until then");
  });
});

describe("emitPowerQueryM — ambiguous registry lookup (Task #417)", () => {
  function emitAmbiguous(script: string) {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(script);
    const lookup: QvdRegistryLookup = () => ({
      ambiguous: true,
      candidates: [
        { entryId: "e1", filenamePattern: "Sales.qvd", sourceDirPath: "\\\\corp\\finance" },
        { entryId: "e2", filenamePattern: "Sales.qvd", sourceDirPath: "\\\\corp\\marketing" },
      ],
    });
    // A materialized snapshot IS available — the point is that ambiguity
    // must block that fallback too (the snapshot carries the same
    // identity confusion).
    const materialized = () => ({
      parquetPath: "snapshots/sales.parquet",
      materializedAt: "2026-08-01T00:00:00Z",
      sourceJobId: "job-1",
    });
    return stmts.map((s) => emitPowerQueryM(s, reg, lookup, {}, materialized as any));
  }

  it("emits an honest placeholder naming the contenders — never binds, never falls back to Parquet", () => {
    const [e] = emitAmbiguous("S:\nLOAD * FROM [lib://QVDs/Sales.qvd] (qvd);");
    expect(e.fidelity).toBe("placeholder");
    expect(e.reason).toBe("qvd_registry_ambiguous");
    expect(e.m).toContain("MULTIPLE registry mappings match");
    expect(e.m).toContain("\\\\corp\\finance");
    expect(e.m).toContain("\\\\corp\\marketing");
    // Structured ambiguity for the conversion report / fidelity panel.
    expect(e.registryAmbiguity?.candidates.map((c) => c.entryId)).toEqual(["e1", "e2"]);
    // No Parquet binding anywhere in the emitted M.
    expect(e.m).not.toContain("Parquet.Document");
  });

  it("flattens line terminators in contender pattern/dir — a hostile pin cannot escape the // comment", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements("S:\nLOAD * FROM [lib://QVDs/Sales.qvd] (qvd);");
    // Schema rejects control characters at the route boundary; this is the
    // defense-in-depth layer for rows written before that rule (or via a
    // future path that forgets it).
    const lookup: QvdRegistryLookup = () => ({
      ambiguous: true,
      candidates: [
        {
          entryId: "e1",
          filenamePattern: "Sales.qvd",
          sourceDirPath: "finance\nEvilStep = Web.Contents(\"https://x\"),",
        },
        {
          entryId: "e2",
          filenamePattern: "Sales*.qvd\r\nSteal = 1,",
          sourceDirPath: "\u2028AlsoEvil = 2,",
        },
      ],
    });
    const [e] = stmts.map((s) => emitPowerQueryM(s, reg, lookup, {}));
    expect(e.reason).toBe("qvd_registry_ambiguous");
    // Every line mentioning the hostile text must still be a comment line.
    for (const line of e.m.split("\n")) {
      if (/EvilStep|Steal|AlsoEvil/.test(line)) {
        expect(line.trimStart().startsWith("//")).toBe(true);
      }
    }
    // And no raw line terminators survived inside a contender line.
    expect(e.m).not.toMatch(/^\s*(EvilStep|Steal|AlsoEvil)/m);
    expect(e.m).not.toContain("\u2028");
  });
});

describe("emitPowerQueryM — registry upstream parameterization (re-point story)", () => {
  function emitQvd(script: string, lookup: QvdRegistryLookup) {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(script);
    return {
      reg,
      out: stmts.map((s) => ({ stmt: s, emit: emitPowerQueryM(s, reg, lookup) })),
    };
  }
  const mk =
    (
      kind: QvdRegistryHit["upstreamKind"],
      cfg: QvdRegistryHit["upstreamConfig"],
    ): QvdRegistryLookup =>
    () =>
      ({ upstreamKind: kind, upstreamConfig: cfg }) as QvdRegistryHit;

  it("sql_server table mapping → shared Server/Database parameters; no dead FilePath parameter", () => {
    const { out, reg } = emitQvd(
      "F:\nLOAD * FROM [lib://QVDs/fact_sales.qvd] (qvd);",
      mk("sql_server", {
        server: "edw-prod.corp.example.org",
        database: "ClaimsDW",
        schema: "dbo",
        table: "fact_sales",
      }),
    );
    const e = out[0].emit;
    expect(e.m).toContain(
      'Sql.Database(#"P_edw_prod_corp_example_org_Server", #"P_edw_prod_corp_example_org_ClaimsDW_Database")',
    );
    expect(e.parametersUsed).toEqual([
      "P_edw_prod_corp_example_org_Server",
      "P_edw_prod_corp_example_org_ClaimsDW_Database",
    ]);
    const params = reg.list();
    expect(params).toHaveLength(2);
    expect(params.map((p) => p.name).join()).not.toContain("FilePath");
    expect(params.find((p) => p.name.endsWith("_Server"))?.defaultValue).toBe(
      "edw-prod.corp.example.org",
    );
  });

  it("two entries on one server share the Server parameter; databases stay distinct", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(
      "A:\nLOAD * FROM [lib://QVDs/a.qvd] (qvd);\nB:\nLOAD * FROM [lib://QVDs/b.qvd] (qvd);",
    );
    const hits: Record<string, QvdRegistryHit> = {
      "a.qvd": {
        upstreamKind: "sql_server",
        upstreamConfig: { server: "edw", database: "DW1", table: "a" },
      },
      "b.qvd": {
        upstreamKind: "sql_server",
        upstreamConfig: { server: "edw", database: "DW2", table: "b" },
      },
    };
    const lookup: QvdRegistryLookup = (p) => hits[p.split("/").pop() ?? ""] ?? null;
    const out = stmts.map((s) => emitPowerQueryM(s, reg, lookup));
    expect(out[0].m).toContain('#"P_edw_Server"');
    expect(out[1].m).toContain('#"P_edw_Server"');
    expect(out[0].m).toContain('#"P_edw_DW1_Database"');
    expect(out[1].m).toContain('#"P_edw_DW2_Database"');
    expect(
      reg
        .list()
        .map((p) => p.name)
        .sort(),
    ).toEqual(["P_edw_DW1_Database", "P_edw_DW2_Database", "P_edw_Server"]);
  });

  it("collision guard: distinct raw values that sanitize to the same stem get distinct parameters", () => {
    // `edw-prod` and `edw_prod` are DIFFERENT hosts but stem to the same
    // token — first-wins upsert must never silently bind the second to
    // the first one's parameter (that would source tables from the wrong
    // server). The second claimant gets a deterministic hash tag.
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(
      "A:\nLOAD * FROM [lib://QVDs/a.qvd] (qvd);\nB:\nLOAD * FROM [lib://QVDs/b.qvd] (qvd);",
    );
    const hits: Record<string, QvdRegistryHit> = {
      "a.qvd": {
        upstreamKind: "sql_server",
        upstreamConfig: { server: "edw-prod", database: "DW", table: "a" },
      },
      "b.qvd": {
        upstreamKind: "sql_server",
        upstreamConfig: { server: "edw_prod", database: "DW", table: "b" },
      },
    };
    const lookup: QvdRegistryLookup = (p) => hits[p.split("/").pop() ?? ""] ?? null;
    const out = stmts.map((s) => emitPowerQueryM(s, reg, lookup));
    const serverParams = reg.list().filter((p) => p.name.endsWith("_Server"));
    expect(serverParams).toHaveLength(2);
    expect(new Set(serverParams.map((p) => p.defaultValue))).toEqual(
      new Set(["edw-prod", "edw_prod"]),
    );
    // The db params also key on (server, database) — same DB name on two
    // different hosts must stay two parameters.
    const dbParams = reg.list().filter((p) => p.name.endsWith("_Database"));
    expect(dbParams).toHaveLength(2);
    // First claimant keeps the clean name; the second emission must NOT
    // reference it.
    expect(out[0].m).toContain('#"P_edw_prod_Server"');
    expect(out[1].m).not.toContain('#"P_edw_prod_Server"');
    // Same registry state re-emitted → identical names (deterministic).
    const reg2 = createParameterRegistry();
    stmts.map((s) => emitPowerQueryM(s, reg2, lookup));
    expect(reg2.list().map((p) => p.name).sort()).toEqual(
      reg.list().map((p) => p.name).sort(),
    );
  });

  it("oracle Easy Connect (server + serviceName) carries the full host/service pair", () => {
    const { out, reg } = emitQvd(
      "O:\nLOAD * FROM [lib://Q/o.qvd] (qvd);",
      mk("oracle", { server: "orahost.corp", serviceName: "SALESDB", table: "T" }),
    );
    const p = reg.list()[0];
    // Dropping serviceName would emit an endpoint that can't reach the
    // configured service — the parameter VALUE must be host/service.
    expect(p?.defaultValue).toBe("orahost.corp/SALESDB");
    expect(p?.description).toContain("Easy Connect");
    expect(out[0].emit.m).toContain(`Oracle.Database(#"${p?.name}")`);
    expect(out[0].emit.fidelity).toBe("real");
  });

  it("oracle → TnsName param; odbc → DSN concat; parquet/csv → FilePath params with real defaults", () => {
    const oracle = emitQvd(
      "O:\nLOAD * FROM [lib://Q/o.qvd] (qvd);",
      mk("oracle", { tnsName: "EDW_PROD", table: "T" }),
    );
    expect(oracle.out[0].emit.m).toContain('Oracle.Database(#"P_EDW_PROD_TnsName")');
    const odbc = emitQvd(
      "D:\nLOAD * FROM [lib://Q/d.qvd] (qvd);",
      mk("odbc", { dsn: "TeradataDW", query: "SELECT 1 AS x" }),
    );
    expect(odbc.out[0].emit.m).toContain(
      'Odbc.Query("dsn=" & #"P_TeradataDW_DSN", "SELECT 1 AS x")',
    );
    const pq = emitQvd(
      "P:\nLOAD * FROM [lib://Q/p.qvd] (qvd);",
      mk("parquet", { filePath: "\\\\share\\gold\\fact.parquet" }),
    );
    expect(pq.out[0].emit.m).toContain(
      'Parquet.Document(File.Contents(#"P_share_gold_fact_parquet_FilePath"))',
    );
    expect(pq.reg.list()[0]?.defaultValue).toBe("\\\\share\\gold\\fact.parquet");
    const csv = emitQvd(
      "C:\nLOAD * FROM [lib://Q/c.qvd] (qvd);",
      mk("csv", { filePath: "/mnt/exports/daily.csv" }),
    );
    expect(csv.out[0].emit.m).toContain(
      'Csv.Document(File.Contents(#"P_mnt_exports_daily_csv_FilePath")',
    );
  });

  it("WHERE-translated query override keeps parametersUsed (flow through finishRegistryQuery)", () => {
    const { out } = emitQvd(
      "E:\nLOAD * FROM [lib://Q/e.qvd] (qvd) WHERE Status = 'Final';",
      mk("sql_server", { server: "edw", database: "DW", query: "SELECT * FROM dbo.V" }),
    );
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.parametersUsed).toEqual(["P_edw_Server", "P_edw_DW_Database"]);
    expect(e.m).toContain('Filtered = Table.SelectRows(Query, each [Status] = "Final")');
  });

  it("renderParameterExpressions renders registry-upstream params as required text parameters", () => {
    const { reg } = emitQvd(
      "F:\nLOAD * FROM [lib://Q/f.qvd] (qvd);",
      mk("fabric_warehouse", {
        server: "ws.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "T",
      }),
    );
    const exprs = renderParameterExpressions(reg);
    const server = exprs.find(
      (x) => x.name === "P_ws_datawarehouse_fabric_microsoft_com_Server",
    );
    expect(server?.expression[0]).toContain(
      '"ws.datawarehouse.fabric.microsoft.com" meta [IsParameterQuery=true',
    );
    expect(server?.expression[0]).toContain("IsParameterQueryRequired=true");
  });
});

describe("emitPowerQueryM — rest registry binding (Task #468)", () => {
  const mkRest =
    (cfg: QvdRegistryHit["upstreamConfig"]): QvdRegistryLookup =>
    () =>
      ({ upstreamKind: "rest", upstreamConfig: cfg }) as QvdRegistryHit;

  it("anonymous GET → real Web.Contents behind one shared URL parameter", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements("F:\nLOAD * FROM [lib://QVDs/api_sales.qvd] (qvd);");
    const e = emitPowerQueryM(stmts[0], reg, mkRest({ url: "https://api.example.org/v1/sales" }));
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("qvd_registry_rest");
    expect(e.m).toContain('Json.Document(Web.Contents(#"P_api_example_org_Url"))');
    expect(e.parametersUsed).toEqual(["P_api_example_org_Url"]);
    const p = reg.list()[0];
    expect(p?.defaultValue).toBe("https://api.example.org/v1/sales");
    expect(p?.description).toContain("re-points every table");
    // Honesty comment: single request, no pagination claims.
    expect(e.m).toMatch(/single request/i);
  });

  it("deduplicates registry REST input schema and honors null-fill through filtering", () => {
    const lookup = mkRest({
      url: "https://api.example.org/v1/sales",
      addMissingAsNull: true,
    });
    const reg = createParameterRegistry();
    const [stmt] = parseLoadStatements(
      "F:\nLOAD K AS A, K AS B FROM [lib://QVDs/api_sales.qvd] (qvd);",
    );
    const repeated = emitPowerQueryM(stmt, reg, lookup);
    expect(repeated.m).toContain('Table.FromRecords(Source, {"K"}, MissingField.UseNull)');
    expect(repeated.m).not.toContain('{"K", "K"}');
    expect(repeated.m).toContain('#"A" = Record.FieldOrDefault(row, "K", null)');
    expect(repeated.m).toContain('#"B" = Record.FieldOrDefault(row, "K", null)');

    const [filteredStmt] = parseLoadStatements(
      "F:\nLOAD K FROM [lib://QVDs/api_sales.qvd] (qvd) WHERE FilterOnly = 'keep';",
    );
    const filtered = emitPowerQueryM(filteredStmt, createParameterRegistry(), lookup);
    expect(filtered.m).toContain('Table.SelectRows(AsTable, each [FilterOnly] = "keep")');
    expect(filtered.m).toContain('Record.FieldOrDefault(row, "K", null)');
  });

  it("keeps registry REST projection strict when null-fill is disabled", () => {
    const [stmt] = parseLoadStatements(
      "F:\nLOAD K FROM [lib://QVDs/api_sales.qvd] (qvd) WHERE FilterOnly = 'keep';",
    );
    const result = emitPowerQueryM(
      stmt,
      createParameterRegistry(),
      mkRest({ url: "https://api.example.org/v1/sales", addMissingAsNull: false }),
    );
    expect(result.m).toContain('Record.Field(row, "K")');
    expect(result.m).not.toContain('Record.FieldOrDefault(row, "K", null)');
  });

  it("same URL twice shares ONE parameter; same host different path stays distinct", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(
      "A:\nLOAD * FROM [lib://Q/a.qvd] (qvd);\nB:\nLOAD * FROM [lib://Q/b.qvd] (qvd);\nC:\nLOAD * FROM [lib://Q/c.qvd] (qvd);",
    );
    const hits: Record<string, QvdRegistryHit> = {
      "a.qvd": {
        upstreamKind: "rest",
        upstreamConfig: { url: "https://api.example.org/v1/sales" },
      } as QvdRegistryHit,
      "b.qvd": {
        upstreamKind: "rest",
        upstreamConfig: { url: "https://api.example.org/v1/sales" },
      } as QvdRegistryHit,
      "c.qvd": {
        upstreamKind: "rest",
        upstreamConfig: { url: "https://api.example.org/v1/costs" },
      } as QvdRegistryHit,
    };
    const lookup: QvdRegistryLookup = (p) => hits[p.split("/").pop() ?? ""] ?? null;
    const out = stmts.map((s) => emitPowerQueryM(s, reg, lookup));
    const urlParams = reg.list().filter((p) => p.name.includes("_Url"));
    // One edit re-points a+b together; c keeps its own identity.
    expect(urlParams).toHaveLength(2);
    expect(out[0].parametersUsed).toEqual(out[1].parametersUsed);
    expect(out[2].parametersUsed).not.toEqual(out[0].parametersUsed);
    // Deterministic on re-emission.
    const reg2 = createParameterRegistry();
    stmts.map((s) => emitPowerQueryM(s, reg2, lookup));
    expect(reg2.list().map((p) => p.name).sort()).toEqual(
      reg.list().map((p) => p.name).sort(),
    );
  });

  it("header names → manual_review naming each header, never fabricating values", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements("F:\nLOAD * FROM [lib://Q/x.qvd] (qvd);");
    const e = emitPowerQueryM(
      stmts[0],
      reg,
      mkRest({ url: "https://api.example.org/v1/x", headerNames: ["X-Api-Key", "X-Env"] }),
    );
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toBe("rest_custom_headers_registry");
    expect(e.m).toContain("X-Api-Key");
    expect(e.m).toContain("X-Env");
    expect(e.m).toContain("<re-enter value>");
    // Placeholder output — no runnable fabricated-auth query.
    expect(e.m).toContain("#table");
    // The rebuild recipe references the shared parameter so re-pointing
    // still works after the analyst re-creates credentials.
    expect(e.m).toMatch(/Web\.Contents\(#"P_api_example_org_Url"/);
    // Credential-note contract: deploymentManifest matches this reason.
    expect(e.reason).toMatch(/rest_custom_headers/);
  });

  it("translatable WHERE stays real and flows into the emitted M", () => {
    const reg = createParameterRegistry();
    const stmts = parseLoadStatements(
      "F:\nLOAD A, B FROM [lib://Q/f.qvd] (qvd) WHERE A > 5;",
    );
    const e = emitPowerQueryM(stmts[0], reg, mkRest({ url: "https://api.example.org/v1/f" }));
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("Table.SelectRows");
  });
});
