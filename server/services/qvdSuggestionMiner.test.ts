import { describe, it, expect } from "vitest";
import {
  mineQvdSuggestions,
  extractStoreStatements,
  computeSignature,
} from "./qvdSuggestionMiner";

describe("qvdSuggestionMiner / extractStoreStatements", () => {
  it("parses bracketed and quoted STORE INTO paths", () => {
    const script = `
      Sales: SQL SELECT * FROM dbo.Sales;
      STORE Sales INTO [lib://QVDStore/Sales.qvd] (qvd);
      STORE [Inventory] INTO 'C:\\\\share\\Inventory.qvd';
      STORE * FROM Customers INTO "lib://qvd/Customers.qvd";
    `;
    const stores = extractStoreStatements(script);
    expect(stores.map((s) => s.qvdBasename)).toEqual([
      "Sales.qvd",
      "Inventory.qvd",
      "Customers.qvd",
    ]);
    expect(stores.map((s) => s.tableName)).toEqual(["Sales", "Inventory", "Customers"]);
    expect(stores.every((s) => s.line >= 1)).toBe(true);
  });

  it("ignores STORE inside line comments", () => {
    const script = `// STORE Foo INTO [Foo.qvd];\nSTORE Real INTO [Real.qvd];`;
    const stores = extractStoreStatements(script);
    expect(stores).toHaveLength(1);
    expect(stores[0].qvdBasename).toBe("Real.qvd");
  });

  it("ignores STORE without a .qvd target", () => {
    const stores = extractStoreStatements("STORE Foo INTO [Foo.csv];");
    expect(stores).toHaveLength(0);
  });
});

describe("qvdSuggestionMiner / mineQvdSuggestions", () => {
  it("pairs SQL SELECT with STORE and emits a high-confidence candidate with database fallback", () => {
    const script = `
      LIB CONNECT TO 'OhioWarehouse';
      Sales:
      SQL SELECT * FROM dbo.fact_sales;
      STORE Sales INTO [lib://qvd/Sales_2024.qvd] (qvd);
    `;
    const got = mineQvdSuggestions(script, { sourceJobId: "job-1" });
    expect(got).toHaveLength(1);
    expect(got[0].filenamePattern).toBe("Sales_2024.qvd");
    expect(got[0].upstreamKind).toBe("sql_server");
    expect(got[0].upstreamConfig.table).toBe("fact_sales");
    expect(got[0].upstreamConfig.schema).toBe("dbo");
    expect(got[0].upstreamConfig.server).toBe("OhioWarehouse");
    // database falls back to LIB CONNECT name so the candidate is
    // accept-ready (validation requires database for sql_server).
    expect(got[0].upstreamConfig.database).toBe("OhioWarehouse");
    expect(got[0].confidence).toBe("high");
    expect(got[0].sourceJobId).toBe("job-1");
    expect(got[0].sourceLine).toBeGreaterThan(0);
    expect(got[0].signature).toMatch(/^[a-f0-9]{64}$/);
    // Task #417 — the STORE directory rides along as origin evidence so
    // accepting the suggestion can pin the mapping to this folder.
    expect(got[0].sourceDirPath).toBe("lib://qvd");
  });

  it("falls back to medium confidence when schema is missing", () => {
    const script = `
      LIB CONNECT TO 'OhioPostgres';
      Customers: SQL SELECT * FROM customers;
      STORE Customers INTO [Customers.qvd] (qvd);
    `;
    const got = mineQvdSuggestions(script);
    expect(got).toHaveLength(1);
    expect(got[0].upstreamKind).toBe("postgres");
    expect(got[0].confidence).toBe("medium");
    expect(got[0].upstreamConfig.schema).toBeUndefined();
    expect(got[0].upstreamConfig.table).toBe("customers");
    // Database still populated from connection name.
    expect(got[0].upstreamConfig.database).toBe("OhioPostgres");
  });

  it("emits a parquet candidate from a LOAD … FROM [*.parquet]", () => {
    const script = `
      Sales: LOAD * FROM [lib://Parquet/sales.parquet] (parquet);
      STORE Sales INTO [Sales.qvd];
    `;
    const got = mineQvdSuggestions(script);
    expect(got).toHaveLength(1);
    expect(got[0].upstreamKind).toBe("parquet");
    expect(got[0].upstreamConfig.filePath).toMatch(/sales\.parquet$/);
    expect(got[0].confidence).toBe("medium");
  });

  it("dedupes candidates with identical signatures within one script", () => {
    const script = `
      LIB CONNECT TO 'WH';
      Sales: SQL SELECT * FROM dbo.sales;
      STORE Sales INTO [Sales.qvd];
      Sales2: SQL SELECT * FROM dbo.sales;
      STORE Sales2 INTO [Sales.qvd];
    `;
    const got = mineQvdSuggestions(script);
    expect(got).toHaveLength(1);
  });

  it("emits nothing when STOREs have no parseable upstream", () => {
    const script = `
      Inline: LOAD * INLINE [ a,b\n1,2 ];
      STORE Inline INTO [Inline.qvd];
    `;
    expect(mineQvdSuggestions(script)).toEqual([]);
  });

  it("returns [] for empty / whitespace scripts", () => {
    expect(mineQvdSuggestions("")).toEqual([]);
    expect(mineQvdSuggestions("   \n  ")).toEqual([]);
  });
});

describe("qvdSuggestionMiner / computeSignature", () => {
  it("is stable across whitespace, casing, and key order in config", () => {
    const a = computeSignature("Sales.qvd", "sql_server", {
      server: "WH",
      database: "EDW",
      schema: "dbo",
      table: "sales",
    });
    const b = computeSignature("  sales.qvd  ", "sql_server", {
      table: "SALES",
      schema: "DBO",
      database: "edw",
      server: "wh",
    });
    expect(a).toBe(b);
  });

  it("differs when kind differs", () => {
    const a = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
    const b = computeSignature("Sales.qvd", "postgres", { table: "sales" });
    expect(a).not.toBe(b);
  });

  it("ignores empty / undefined config fields", () => {
    const a = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
    const b = computeSignature("Sales.qvd", "sql_server", {
      table: "sales",
      server: "",
      schema: undefined as any,
    });
    expect(a).toBe(b);
  });

  // Task #417 — composite identity. The dir pin joins the signature, but
  // the dirless form must stay byte-identical to the pre-#417 scheme so
  // every signature already stored in qvd_registry_suggestions remains
  // valid without a re-signing migration.
  describe("sourceDirPath in signatures (Task #417)", () => {
    it("BACK-COMPAT: null / undefined / blank dir all equal the legacy dirless signature", () => {
      const legacy = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
      expect(computeSignature("Sales.qvd", "sql_server", { table: "sales" }, null)).toBe(legacy);
      expect(computeSignature("Sales.qvd", "sql_server", { table: "sales" }, undefined)).toBe(legacy);
      expect(computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "   ")).toBe(legacy);
    });

    it("a dir pin changes the signature (same intent, different origin = different row)", () => {
      const dirless = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
      const pinned = computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "lib://Store/Out");
      expect(pinned).not.toBe(dirless);
    });

    it("dir spellings normalize — backslashes, trailing separators, case dedup to one signature", () => {
      const a = computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "Data\\Out");
      const b = computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "data/out/");
      expect(a).toBe(b);
    });

    it("different dirs produce different signatures", () => {
      const a = computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "finance/out");
      const b = computeSignature("Sales.qvd", "sql_server", { table: "sales" }, "marketing/out");
      expect(a).not.toBe(b);
    });
  });
});
