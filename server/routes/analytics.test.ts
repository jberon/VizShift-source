import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import type { DuplicateDetectionReport } from "@shared/analytics";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  setupAuth: () => {},
}));

const mockReport: DuplicateDetectionReport = {
  groups: [
    {
      id: "j1",
      primaryDashboard: {
        id: "j1",
        name: "Patient Census Dashboard",
        department: "Nursing",
        owner: "alice",
        lastAccessed: new Date("2025-01-01").toISOString(),
        viewCount: 0,
        dataSourceCount: 2,
        expressionCount: 5,
        fileSize: "4.0 MB",
      },
      duplicates: [
        {
          id: "j2",
          name: "Patient Census Dashboard Copy",
          department: "Nursing",
          owner: "bob",
          lastAccessed: new Date("2024-12-01").toISOString(),
          viewCount: 0,
          dataSourceCount: 2,
          expressionCount: 5,
          fileSize: "4.0 MB",
        },
      ],
      similarityScore: 95,
      matchType: "exact",
      recommendation: "keep_primary",
      potentialSavings: { storage: "4.0 MB", maintenance: "4 hrs/month" },
    },
  ],
  totalGroups: 1,
  totalDuplicateDashboards: 1,
  totalPotentialStorageBytes: 4 * 1024 * 1024,
  totalPotentialMaintenanceHours: 4,
  generatedAt: new Date().toISOString(),
};

vi.mock("../storage", () => ({
  storage: {
    getDuplicateGroups: vi.fn(async () => mockReport),
    getDataQualityReport: vi.fn(async () => ({ sources: [], issues: [], validationRules: [], overallScore: 87, criticalIssues: 0, warningIssues: 0, infoIssues: 0, generatedAt: new Date().toISOString() })),
    getChangeImpact: vi.fn(async () => ({ departments: [], processImpacts: [], trainingNeeds: [], totalUsers: 100, impactedUsers: 50, totalReports: 12, totalTrainingHours: 200, generatedAt: new Date().toISOString() })),
  },
}));

let app: Express;
let registerAnalyticsRoutes: (a: Express) => void;
let registerWave9Routes: (a: Express) => void;
let registerWave10Routes: (a: Express) => void;
let registerWave11Routes: (a: Express) => void;
let registerWave12Routes: (a: Express) => void;
let registerWave13Routes: (a: Express) => void;
let registerWave14Routes: (a: Express) => void;
let registerWave15Routes: (a: Express) => void;
let registerWave16Routes: (a: Express) => void;
let registerWave17Routes: (a: Express) => void;
let registerWave18Routes: (a: Express) => void;

// Cold import pulls in the wave9–18 route graph; bump hook timeout to
// avoid a load-induced flake under full-suite parallelism.
beforeAll(async () => {
  ({ registerAnalyticsRoutes, registerWave9Routes, registerWave10Routes, registerWave11Routes, registerWave12Routes, registerWave13Routes, registerWave14Routes, registerWave15Routes, registerWave16Routes, registerWave17Routes, registerWave18Routes } = await import("./analytics"));
}, 60_000);

beforeEach(async () => {
  vi.clearAllMocks();
  app = express();
  app.use(express.json());
  registerAnalyticsRoutes(app);
  registerWave9Routes(app);
  registerWave10Routes(app);
  registerWave11Routes(app);
  registerWave12Routes(app);
  registerWave13Routes(app);
  registerWave14Routes(app);
  registerWave15Routes(app);
  registerWave16Routes(app);
  registerWave17Routes(app);
  registerWave18Routes(app);
});

describe("GET /api/analytics/duplicate-groups", () => {
  it("returns the duplicate detection report from storage", async () => {
    const res = await request(app).get("/api/analytics/duplicate-groups");
    expect(res.status).toBe(200);
    expect(res.body.totalGroups).toBe(1);
    expect(res.body.totalDuplicateDashboards).toBe(1);
    expect(res.body.groups).toHaveLength(1);
    expect(res.body.groups[0].matchType).toBe("exact");
    expect(res.body.groups[0].duplicates[0].name).toContain("Copy");
  });
});

describe("GET /api/analytics/data-quality", () => {
  it("returns the data quality report", async () => {
    const res = await request(app).get("/api/analytics/data-quality");
    expect(res.status).toBe(200);
    expect(res.body.overallScore).toBe(87);
  });
});

describe("GET /api/analytics/change-impact", () => {
  it("returns the change impact report", async () => {
    const res = await request(app).get("/api/analytics/change-impact");
    expect(res.status).toBe(200);
    expect(res.body.totalUsers).toBe(100);
    expect(res.body.impactedUsers).toBe(50);
  });
});

describe("POST /api/analytics/circular-references", () => {
  it("rejects empty script", async () => {
    const res = await request(app).post("/api/analytics/circular-references").send({ script: "" });
    expect(res.status).toBe(400);
  });

  it("returns analysis result for valid script", async () => {
    const script = `Orders:\nLOAD OrderID, CustomerID FROM Orders.qvd;\n\nCustomers:\nLOAD CustomerID, OrderID FROM Customers.qvd;`;
    const res = await request(app).post("/api/analytics/circular-references").send({ script });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("relationships");
    expect(res.body).toHaveProperty("cycles");
    expect(res.body).toHaveProperty("totalTables");
    expect(res.body).toHaveProperty("resolutionStrategies");
  });

  it("preserves legacy keys while surfacing manual-review diagnostics", async () => {
    const res = await request(app)
      .post("/api/analytics/circular-references")
      .send({ script: "QUALIFY *; A: LOAD K FROM a.qvd; B: LOAD K FROM b.qvd;" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      relationships: [],
      cycles: [],
      totalTables: 0,
      totalRelationships: 0,
      truncated: true,
      parserVersion: "load-v2",
    });
    expect(res.body.diagnostics[0]).toMatchObject({ requiresManualReview: true });
  });
});

describe("POST /api/analytics/synthetic-keys", () => {
  it("rejects missing script", async () => {
    const res = await request(app).post("/api/analytics/synthetic-keys").send({});
    expect(res.status).toBe(400);
  });

  it("returns synthetic key analysis", async () => {
    const script = `Orders:\nLOAD OrderID, CustomerID, ProductID FROM Orders.qvd;\n\nLineItems:\nLOAD OrderID, CustomerID, Quantity FROM LineItems.qvd;`;
    const res = await request(app).post("/api/analytics/synthetic-keys").send({ script });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("issues");
    expect(res.body).toHaveProperty("tables");
    expect(res.body).toHaveProperty("summary");
  });

  it("returns synthetic diagnostics without removing legacy response keys", async () => {
    const res = await request(app)
      .post("/api/analytics/synthetic-keys")
      .send({ script: "A: LOAD * FROM a.qvd;" });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("issues");
    expect(res.body).toHaveProperty("tables");
    expect(res.body).toHaveProperty("summary");
    expect(res.body).toMatchObject({ parserVersion: "load-v2" });
    expect(res.body.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "wildcard_unsupported", requiresManualReview: true }),
    ]));
  });
});

describe("POST /api/analytics/set-analysis-conversion", () => {
  it("rejects empty expression", async () => {
    const res = await request(app)
      .post("/api/analytics/set-analysis-conversion")
      .send({ expression: "" });
    expect(res.status).toBe(400);
  });

  it("returns DAX for current selection set", async () => {
    const res = await request(app)
      .post("/api/analytics/set-analysis-conversion")
      .send({ expression: "Sum({$} Sales)" });
    expect(res.status).toBe(200);
    // The primary engine bracket-wraps column refs (e.g. `SUM( [Sales])`), so
    // assert the aggregation shape tolerantly rather than on exact spacing.
    expect(res.body.dax).toMatch(/SUM\(\s*\[?Sales\]?\)/i);
    expect(res.body.patternsUsed).toContain("Current selection context {$}");
    expect(Array.isArray(res.body.steps)).toBe(true);
  });

  it("flags unrecognized expressions with a warning", async () => {
    const res = await request(app)
      .post("/api/analytics/set-analysis-conversion")
      .send({ expression: "plain text no set" });
    expect(res.status).toBe(200);
    expect(res.body.dax).toContain("No set analysis detected");
  });
});

describe("POST /api/analytics/variable-conversion", () => {
  it("rejects single mode without variable", async () => {
    const res = await request(app)
      .post("/api/analytics/variable-conversion")
      .send({ mode: "single" });
    expect(res.status).toBe(400);
  });

  it("converts a single dynamic-date variable", async () => {
    const res = await request(app)
      .post("/api/analytics/variable-conversion")
      .send({
        mode: "single",
        variable: {
          name: "vToday",
          definition: "LET vToday = Today();",
          type: "dynamic",
          usagePattern: "Date calculations",
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.parsedCount).toBe(1);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].daxCode).toContain("TODAY()");
    expect(res.body.results[0].variableType).toBe("Dynamic Date");
  });

  it("parses and converts batch input", async () => {
    const batch = `LET vToday = Today();\nSET vCurrency = 'USD';`;
    const res = await request(app)
      .post("/api/analytics/variable-conversion")
      .send({ mode: "batch", batch });
    expect(res.status).toBe(200);
    expect(res.body.parsedCount).toBe(2);
    expect(res.body.results.map((r: { originalName: string }) => r.originalName)).toEqual([
      "vToday",
      "vCurrency",
    ]);
  });

  it("returns parsedCount=0 for batch with no variables", async () => {
    const res = await request(app)
      .post("/api/analytics/variable-conversion")
      .send({ mode: "batch", batch: "// just a comment\nrandom text" });
    expect(res.status).toBe(200);
    expect(res.body.parsedCount).toBe(0);
    expect(res.body.results).toHaveLength(0);
  });
});

describe("POST /api/analytics/preceding-load-flatten", () => {
  it("rejects empty script", async () => {
    const res = await request(app)
      .post("/api/analytics/preceding-load-flatten")
      .send({ script: "" });
    expect(res.status).toBe(400);
  });

  it("flattens a simple preceding load to all 3 output formats", async () => {
    const script = `LOAD Upper(Name) as Name\nLOAD * FROM Customers;`;
    const res = await request(app)
      .post("/api/analytics/preceding-load-flatten")
      .send({ script });
    expect(res.status).toBe(200);
    expect(res.body.loadCount).toBeGreaterThan(0);
    expect(res.body.powerQuery).toContain("Text.Upper");
    expect(res.body.sql).toContain("UPPER(Name)");
    expect(res.body.dax).toContain("UPPER(Name)");
    expect(Array.isArray(res.body.steps)).toBe(true);
    expect(Array.isArray(res.body.warnings)).toBe(true);
  });

  it("emits a no-statement message when script has no LOAD", async () => {
    const res = await request(app)
      .post("/api/analytics/preceding-load-flatten")
      .send({ script: "// just a comment" });
    expect(res.status).toBe(200);
    expect(res.body.loadCount).toBe(0);
    expect(res.body.powerQuery).toContain("No LOAD statements detected");
  });
});

describe("POST /api/analytics/etl-conversion", () => {
  it("rejects empty script", async () => {
    const res = await request(app).post("/api/analytics/etl-conversion").send({ script: "", targetDialect: "postgresql" });
    expect(res.status).toBe(400);
  });
  it("converts a Qlik load script and returns matched mappings", async () => {
    const script = `LOAD Upper(Region) as Region, If(Revenue > 100, 'High', 'Low') as Tier, ApplyMap('Map', Code) as X FROM customers WHERE Exists(CustomerID);`;
    const res = await request(app).post("/api/analytics/etl-conversion").send({ script, targetDialect: "snowflake" });
    expect(res.status).toBe(200);
    expect(res.body.targetDialect).toBe("snowflake");
    expect(res.body.sql).toContain("SNOWFLAKE");
    expect(res.body.dbt).toContain("dbt model");
    const qlikPatterns = res.body.mappings.map((m: { qlik: string }) => m.qlik);
    expect(qlikPatterns.some((q: string) => q.includes("Upper"))).toBe(true);
    expect(qlikPatterns.some((q: string) => q.includes("ApplyMap"))).toBe(true);
    expect(res.body.warnings.length).toBeGreaterThan(0);
  });
  it("defaults dialect to postgresql when omitted", async () => {
    const res = await request(app).post("/api/analytics/etl-conversion").send({ script: "LOAD * FROM t;" });
    expect(res.status).toBe(200);
    expect(res.body.targetDialect).toBe("postgresql");
  });
});

describe("POST /api/analytics/mapping-conversion", () => {
  it("rejects empty expression", async () => {
    const res = await request(app).post("/api/analytics/mapping-conversion").send({ expression: "" });
    expect(res.status).toBe(400);
  });
  it("converts APPLYMAP with default value to LOOKUPVALUE with alternate", async () => {
    const res = await request(app).post("/api/analytics/mapping-conversion").send({ expression: "APPLYMAP('CountryMap', CountryCode, 'Unknown')" });
    expect(res.status).toBe(200);
    expect(res.body.dax).toContain("LOOKUPVALUE");
    expect(res.body.dax).toContain("CountryMap");
    expect(res.body.dax).toContain("\"Unknown\"");
    expect(res.body.patternsUsed).toContain("Default value handling");
  });
  it("recognizes nested APPLYMAP", async () => {
    const res = await request(app).post("/api/analytics/mapping-conversion").send({ expression: "APPLYMAP('RegionMap', APPLYMAP('CountryMap', CountryCode))" });
    expect(res.status).toBe(200);
    expect(res.body.patternsUsed).toContain("APPLYMAP function");
    expect(res.body.dax).toContain("LOOKUPVALUE");
    expect(res.body.dax).toContain("RegionMap");
  });
  it("recognizes MAPPING LOAD INLINE definition", async () => {
    const res = await request(app).post("/api/analytics/mapping-conversion").send({ expression: "CountryMap: MAPPING LOAD * INLINE [ Key, Value ]" });
    expect(res.status).toBe(200);
    expect(res.body.dax).toContain("DATATABLE");
    expect(res.body.patternsUsed).toContain("Inline mapping definition");
  });
});

describe("POST /api/analytics/calendar-generation", () => {
  const baseConfig = {
    startDate: "2024-01-01",
    endDate: "2024-12-31",
    fiscalYearStartMonth: 7,
    includeIsoWeek: false,
    includeQuarter: true,
    includeFiscalFields: false,
    includeWeekday: true,
    weekStartsOn: "sunday" as const,
    outputFormat: "dax" as const,
  };
  it("rejects malformed date strings", async () => {
    const res = await request(app).post("/api/analytics/calendar-generation").send({ config: { ...baseConfig, startDate: "01/01/2024" } });
    expect(res.status).toBe(400);
  });
  it("generates a DAX calendar with quarter and weekday fields", async () => {
    const res = await request(app).post("/api/analytics/calendar-generation").send({ config: baseConfig });
    expect(res.status).toBe(200);
    expect(res.body.output).toContain("CALENDAR");
    expect(res.body.output).toContain("Quarter");
    expect(res.body.output).toContain("WeekNumber");
    expect(res.body.fields).toContain("Year");
    expect(res.body.fields).toContain("Quarter");
  });
  it("generates a Power Query M calendar when outputFormat=powerquery", async () => {
    const res = await request(app).post("/api/analytics/calendar-generation").send({ config: { ...baseConfig, outputFormat: "powerquery" } });
    expect(res.status).toBe(200);
    expect(res.body.output).toContain("List.Dates");
    expect(res.body.output).toContain("Date.Year");
  });
  it("generates CALENDARAUTO guidance when outputFormat=calendarauto", async () => {
    const res = await request(app).post("/api/analytics/calendar-generation").send({ config: { ...baseConfig, outputFormat: "calendarauto", includeFiscalFields: true } });
    expect(res.status).toBe(200);
    expect(res.body.output).toContain("CALENDARAUTO");
    expect(res.body.output).toContain("FiscalYear");
    expect(res.body.fields).toContain("FiscalYear");
  });
  it("auto-enables fiscal fields when qlikScript hints at FiscalYear", async () => {
    const res = await request(app).post("/api/analytics/calendar-generation").send({
      config: { ...baseConfig, includeFiscalFields: false },
      qlikScript: "LOAD If(Month(Date)>=7, Year(Date)+1, Year(Date)) as FiscalYear FROM x;",
    });
    expect(res.status).toBe(200);
    expect(res.body.output).toContain("FiscalYear");
    expect(res.body.fields).toContain("FiscalYear");
  });
});

describe("POST /api/analytics/binary-load-parse", () => {
  it("rejects empty script", async () => {
    const res = await request(app).post("/api/analytics/binary-load-parse").send({ script: "" });
    expect(res.status).toBe(400);
  });
  it("detects BINARY, Include, and Must_Include statements with line numbers", async () => {
    const script = `BINARY [lib://Data/Master.qvw];\n$(Include=lib://Scripts/Common.qvs);\n$(Must_Include=lib://Config/Conn.qvs);`;
    const res = await request(app).post("/api/analytics/binary-load-parse").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.summary.totalBinary).toBe(1);
    expect(res.body.summary.totalInclude).toBe(1);
    expect(res.body.summary.totalMustInclude).toBe(1);
    expect(res.body.dependencies).toHaveLength(3);
    expect(res.body.dependencies[0].lineNumber).toBe(1);
    expect(res.body.dependencies[2].type).toBe("must_include");
  });
  it("flags duplicate paths and multi-BINARY warnings", async () => {
    const script = `BINARY [lib://Data/A.qvw];\nBINARY [lib://Data/A.qvw];`;
    const res = await request(app).post("/api/analytics/binary-load-parse").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.warnings.some((w: string) => w.toLowerCase().includes("duplicate"))).toBe(true);
    expect(res.body.warnings.some((w: string) => w.toLowerCase().includes("multiple binary"))).toBe(true);
  });
  it("flags dynamic-variable Include paths as unresolved", async () => {
    const script = `$(Include=lib://Scripts/$(vEnv)/Common.qvs);`;
    const res = await request(app).post("/api/analytics/binary-load-parse").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.dependencies[0].resolved).toBe(false);
    expect(res.body.warnings.some((w: string) => w.includes("Dynamic variable"))).toBe(true);
  });
});

describe("POST /api/analytics/alternate-states-recommend", () => {
  it("rejects empty array", async () => {
    const res = await request(app).post("/api/analytics/alternate-states-recommend").send({ stateDefinitions: [] });
    expect(res.status).toBe(400);
  });
  it("rejects unknown useCase", async () => {
    const res = await request(app).post("/api/analytics/alternate-states-recommend").send({
      stateDefinitions: [{ id: "1", stateName: "X", associatedObjects: "", expressions: "", purpose: "", useCase: "bogus" }],
    });
    expect(res.status).toBe(400);
  });
  it("emits a recommendation per state with expected pattern + complexity", async () => {
    const res = await request(app).post("/api/analytics/alternate-states-recommend").send({
      stateDefinitions: [
        { id: "1", stateName: "PriorYear", associatedObjects: "Year", expressions: "Sum({PY}Sales)", purpose: "YoY compare", useCase: "period_comparison" },
        { id: "2", stateName: "WhatIf", associatedObjects: "GrowthRate", expressions: "", purpose: "Scenario", useCase: "scenario_analysis" },
        { id: "3", stateName: "FreeFilter", associatedObjects: "Region", expressions: "", purpose: "Independent slice", useCase: "independent_filtering" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations).toHaveLength(3);
    expect(res.body.recommendations[0].pattern).toContain("Field Parameters");
    expect(res.body.recommendations[1].pattern).toContain("What-If");
    expect(res.body.recommendations[2].pattern).toContain("Disconnected Slicers");
    expect(res.body.summary.total).toBe(3);
    expect(res.body.summary.medium).toBe(1);
    expect(res.body.summary.low).toBe(2);
    expect(res.body.migrationGuide).toContain("# Alternate States Migration Guide");
    expect(res.body.migrationGuide).toContain("PriorYear");
  });
});

describe("POST /api/analytics/calculation-groups-build", () => {
  const baseGroup = {
    id: "g1",
    name: "Time Intelligence",
    description: "YTD/PY",
    precedence: 10,
    items: [
      { id: "i1", name: "Current", ordinal: 0, expression: "SELECTEDMEASURE()", description: "", enabled: true },
      { id: "i2", name: "YTD", ordinal: 1, expression: "CALCULATE(SELECTEDMEASURE(), DATESYTD('Date'[Date]))", description: "", enabled: true },
      { id: "i3", name: "Disabled", ordinal: 2, expression: "BLANK()", description: "", enabled: false },
    ],
  };
  it("rejects empty groups array", async () => {
    const res = await request(app).post("/api/analytics/calculation-groups-build").send({ groups: [] });
    expect(res.status).toBe(400);
  });
  it("emits DAX + BIM JSON for one group, excluding disabled items", async () => {
    const res = await request(app).post("/api/analytics/calculation-groups-build").send({ groups: [baseGroup] });
    expect(res.status).toBe(200);
    expect(res.body.dax).toContain("CALCULATIONGROUP 'Time Intelligence'");
    expect(res.body.dax).toContain("PRECEDENCE = 10");
    expect(res.body.dax).toContain("CALCULATIONITEM 'Current'");
    expect(res.body.dax).toContain("CALCULATIONITEM 'YTD'");
    expect(res.body.dax).not.toContain("CALCULATIONITEM 'Disabled'");
    expect(res.body.summary).toEqual({ totalGroups: 1, totalItems: 3, enabledItems: 2 });
    const bim = res.body.bim as { compatibilityLevel: number; model: { calculationGroups: Array<{ name: string; calculationItems: unknown[] }> } };
    expect(bim.compatibilityLevel).toBe(1600);
    expect(bim.model.calculationGroups[0].calculationItems).toHaveLength(2);
  });
  it("warns on duplicate precedence and group with no enabled items", async () => {
    const res = await request(app).post("/api/analytics/calculation-groups-build").send({
      groups: [
        baseGroup,
        { ...baseGroup, id: "g2", name: "Currency", items: [{ id: "i9", name: "Off", ordinal: 0, expression: "BLANK()", description: "", enabled: false }] },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.warnings.some((w: string) => w.toLowerCase().includes("duplicate precedence"))).toBe(true);
    expect(res.body.warnings.some((w: string) => w.includes("no enabled items"))).toBe(true);
  });
  it("warns on duplicate ordinal within a group", async () => {
    const res = await request(app).post("/api/analytics/calculation-groups-build").send({
      groups: [
        {
          ...baseGroup,
          items: [
            { id: "i1", name: "A", ordinal: 5, expression: "SELECTEDMEASURE()", description: "", enabled: true },
            { id: "i2", name: "B", ordinal: 5, expression: "SELECTEDMEASURE()", description: "", enabled: true },
          ],
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.warnings.some((w: string) => w.includes("duplicate ordinal"))).toBe(true);
  });
});

describe("POST /api/analytics/qvd-optimization-analyze", () => {
  it("rejects empty script", async () => {
    const res = await request(app).post("/api/analytics/qvd-optimization-analyze").send({ script: "" });
    expect(res.status).toBe(400);
  });
  it("scores a clean star-LOAD high and reports zero issues", async () => {
    const script = [
      `A: LOAD * FROM [lib://Data/A.qvd] (qvd);`,
      `B: LOAD * FROM [lib://Data/B.qvd] (qvd);`,
      `C: LOAD * FROM [lib://Data/C.qvd] (qvd);`,
    ].join("\n");
    const res = await request(app).post("/api/analytics/qvd-optimization-analyze").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.issues).toHaveLength(0);
    expect(res.body.score).toBeGreaterThanOrEqual(80);
    expect(res.body.summary.optimizedLoads).toBe(3);
  });
  it("flags WHERE, ApplyMap, Upper(), and Year() patterns and lowers score", async () => {
    const script = [
      "Products:",
      "LOAD ProductID, Upper(ProductName) as ProductName FROM [lib://Data/Products.qvd] (qvd);",
      "Orders:",
      "LOAD OrderID, ApplyMap('M', K) as Status FROM [lib://Data/Orders.qvd] (qvd) WHERE Year(OrderDate) >= 2023;",
    ].join("\n");
    const res = await request(app).post("/api/analytics/qvd-optimization-analyze").send({ script });
    expect(res.status).toBe(200);
    const patterns = res.body.issues.map((i: { pattern: string }) => i.pattern);
    expect(patterns).toContain("Field Transformation");
    expect(patterns).toContain("ApplyMap Lookup");
    expect(patterns).toContain("WHERE Clause");
    expect(patterns).toContain("Date Function");
    expect(res.body.summary.applyMapCount).toBe(1);
    expect(res.body.summary.whereClauseCount).toBe(1);
    expect(res.body.score).toBeLessThan(80);
  });
  it("does not double-count Exists() WHERE as a generic WHERE", async () => {
    const script = `LOAD * FROM [lib://Data/A.qvd] (qvd) WHERE Exists(CustomerID);`;
    const res = await request(app).post("/api/analytics/qvd-optimization-analyze").send({ script });
    expect(res.status).toBe(200);
    const patterns = res.body.issues.map((i: { pattern: string }) => i.pattern);
    expect(patterns).toContain("Exists() Filter");
    expect(patterns).not.toContain("WHERE Clause");
  });
});

describe("POST /api/analytics/qvd-schema-extract", () => {
  const sampleXml = `<?xml version="1.0" encoding="utf-8"?>
<QvdTableHeader>
  <CreatorDoc>SalesApp.qvf</CreatorDoc>
  <CreateUtcTime>2024-01-15 08:30:00</CreateUtcTime>
  <TableName>FactSales</TableName>
  <NoOfRecords>125000</NoOfRecords>
  <Fields>
    <QvdFieldHeader><FieldName>OrderID</FieldName><Type>INTEGER</Type><ByteWidth>4</ByteWidth><FixPointDecimals>0</FixPointDecimals><Tags><String>$integer</String><String>$key</String></Tags></QvdFieldHeader>
    <QvdFieldHeader><FieldName>OrderDate</FieldName><Type>REAL</Type><ByteWidth>8</ByteWidth><FixPointDecimals>0</FixPointDecimals><Tags><String>$numeric</String><String>$date</String></Tags></QvdFieldHeader>
    <QvdFieldHeader><FieldName>Amount</FieldName><Type>FIX</Type><ByteWidth>8</ByteWidth><FixPointDecimals>2</FixPointDecimals><Tags><String>$numeric</String></Tags></QvdFieldHeader>
  </Fields>
</QvdTableHeader>`;
  it("rejects empty xml", async () => {
    const res = await request(app).post("/api/analytics/qvd-schema-extract").send({ xml: "" });
    expect(res.status).toBe(400);
  });
  it("parses one QVD header, maps types, promotes $date tag to Date", async () => {
    const res = await request(app).post("/api/analytics/qvd-schema-extract").send({ xml: sampleXml });
    expect(res.status).toBe(200);
    expect(res.body.schemas).toHaveLength(1);
    const s = res.body.schemas[0];
    expect(s.tableName).toBe("FactSales");
    expect(s.rowCount).toBe(125000);
    expect(s.fields).toHaveLength(3);
    const orderId = s.fields.find((f: { name: string }) => f.name === "OrderID");
    expect(orderId.powerBiType).toBe("Whole Number");
    const orderDate = s.fields.find((f: { name: string }) => f.name === "OrderDate");
    expect(orderDate.powerBiType).toBe("Date");
    const amount = s.fields.find((f: { name: string }) => f.name === "Amount");
    expect(amount.powerBiType).toBe("Decimal Number");
    expect(s.powerQueryM).toContain("Qvd.Tables");
    expect(s.powerQueryM).toContain('"OrderID", Int64.Type');
    expect(res.body.totals).toEqual({ tables: 1, fields: 3, records: 125000 });
  });
  it("splits multiple concatenated XML blocks", async () => {
    const res = await request(app).post("/api/analytics/qvd-schema-extract").send({ xml: sampleXml + "\n" + sampleXml });
    expect(res.status).toBe(200);
    expect(res.body.schemas).toHaveLength(2);
    expect(res.body.totals.tables).toBe(2);
    expect(res.body.totals.records).toBe(250000);
  });
  it("emits warnings for malformed input with no fields", async () => {
    const res = await request(app).post("/api/analytics/qvd-schema-extract").send({ xml: "<?xml version=\"1.0\"?><QvdTableHeader><TableName>X</TableName></QvdTableHeader>" });
    expect(res.status).toBe(200);
    expect(res.body.schemas[0].warnings).toContain("No fields detected - verify XML format is correct");
    expect(res.body.warnings).toContain("No schemas with fields detected — input may be malformed");
  });
});

describe("POST /api/analytics/qvd-parquet-plan", () => {
  const baseFiles = [
    { id: "f1", name: "Sales.qvd", sizeBytes: 2_400_000_000, rows: 15_000_000, columns: 28 },
    { id: "f2", name: "Customers.qvd", sizeBytes: 456_000_000, rows: 2_300_000, columns: 42 },
  ];
  it("rejects empty file list", async () => {
    const res = await request(app).post("/api/analytics/qvd-parquet-plan").send({
      files: [], config: { outputFormat: "parquet", compression: "snappy", partitionBy: [], destination: "local" },
    });
    expect(res.status).toBe(400);
  });
  it("rejects invalid outputFormat", async () => {
    const res = await request(app).post("/api/analytics/qvd-parquet-plan").send({
      files: baseFiles, config: { outputFormat: "orc", compression: "snappy", partitionBy: [], destination: "local" },
    });
    expect(res.status).toBe(400);
  });
  it("plans Parquet+snappy and reports ~68% savings, sets destination paths", async () => {
    const res = await request(app).post("/api/analytics/qvd-parquet-plan").send({
      files: baseFiles, config: { outputFormat: "parquet", compression: "snappy", partitionBy: [], destination: "azure" },
    });
    expect(res.status).toBe(200);
    expect(res.body.plan).toHaveLength(2);
    expect(res.body.plan[0].destinationPath).toContain("abfss://");
    expect(res.body.plan[0].destinationPath).toContain(".parquet");
    expect(res.body.plan[0].compressionRatio).toBeGreaterThan(50);
    expect(res.body.totals.savingsPercent).toBeGreaterThan(50);
    expect(res.body.scriptSnippets.python).toContain("qvd_reader");
    expect(res.body.scriptSnippets.spark).toContain("SparkSession");
  });
  it("warns when CSV chosen and when partitionBy > 3", async () => {
    const res = await request(app).post("/api/analytics/qvd-parquet-plan").send({
      files: baseFiles,
      config: { outputFormat: "csv", compression: "none", partitionBy: ["a", "b", "c", "d"], destination: "local" },
    });
    expect(res.status).toBe(200);
    expect(res.body.warnings.some((w: string) => w.toLowerCase().includes("csv"))).toBe(true);
    expect(res.body.warnings.some((w: string) => w.toLowerCase().includes("partition"))).toBe(true);
  });
});

describe("POST /api/analytics/nprinting-convert", () => {
  it("rejects empty features", async () => {
    const res = await request(app).post("/api/analytics/nprinting-convert").send({
      templateName: "X", reportType: "Excel", features: [],
    });
    expect(res.status).toBe(400);
  });
  it("rejects missing templateName", async () => {
    const res = await request(app).post("/api/analytics/nprinting-convert").send({
      reportType: "Excel", features: ["Table Loops"],
    });
    expect(res.status).toBe(400);
  });
  it("scores 100 when all features fully supported", async () => {
    const res = await request(app).post("/api/analytics/nprinting-convert").send({
      templateName: "All Green",
      reportType: "Word",
      features: ["Text Placeholders", "Table Loops", "If Conditions", "Variable Definitions"],
    });
    expect(res.status).toBe(200);
    expect(res.body.compatibilityScore).toBe(100);
    expect(res.body.fullySupportedFeatures.length).toBe(4);
    expect(res.body.partiallySupportedFeatures.length).toBe(0);
    expect(res.body.unsupportedFeatures.length).toBe(0);
    expect(res.body.featureBreakdown).toEqual({ full: 4, partial: 0, unsupported: 0, unknown: 0 });
  });
  it("buckets partial + unsupported features and lowers score", async () => {
    const res = await request(app).post("/api/analytics/nprinting-convert").send({
      templateName: "Mixed",
      reportType: "Excel",
      features: ["Table Loops", "Multi-sheet Excel", "QVD Data Connection", "NPrinting Macros", "Qlik Selections"],
    });
    expect(res.status).toBe(200);
    expect(res.body.fullySupportedFeatures.length).toBeGreaterThanOrEqual(1);
    expect(res.body.partiallySupportedFeatures.length).toBeGreaterThanOrEqual(2);
    expect(res.body.unsupportedFeatures.length).toBeGreaterThanOrEqual(2);
    expect(res.body.compatibilityScore).toBeLessThan(60);
    expect(res.body.manualInterventions.some((m: string) => /qlik/i.test(m))).toBe(true);
  });
  it("flags unrecognized features without throwing", async () => {
    const res = await request(app).post("/api/analytics/nprinting-convert").send({
      templateName: "Unknown",
      features: ["Some Random Made-Up Feature Z"],
    });
    expect(res.status).toBe(200);
    expect(res.body.unrecognizedFeatures).toEqual(["Some Random Made-Up Feature Z"]);
    expect(res.body.featureBreakdown.unknown).toBe(1);
    expect(res.body.compatibilityScore).toBe(50);
  });
});

describe("POST /api/analytics/extension-map", () => {
  it("rejects empty extensionNames", async () => {
    const res = await request(app).post("/api/analytics/extension-map").send({ extensionNames: [] });
    expect(res.status).toBe(400);
  });
  it("matches known extensions by exact name", async () => {
    const res = await request(app).post("/api/analytics/extension-map").send({
      extensionNames: ["Qlik Sense Sankey Chart", "Qlik Sense Treemap"],
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.matched).toBe(2);
    expect(res.body.summary.unmatched).toBe(0);
    expect(res.body.summary.easyCount).toBe(2);
    expect(res.body.mappings[0].alternatives.length).toBeGreaterThan(0);
    expect(res.body.summary.avgMatchScore).toBeGreaterThan(80);
  });
  it("matches by keyword fuzzy substring", async () => {
    const res = await request(app).post("/api/analytics/extension-map").send({
      extensionNames: ["custom sankey diagram", "Word Cloud Visual"],
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.matched).toBe(2);
  });
  it("flags unknown extensions and dedupes duplicates", async () => {
    const res = await request(app).post("/api/analytics/extension-map").send({
      extensionNames: ["Qlik Sense Sankey Chart", "qlik sense sankey chart", "Some Proprietary Widget"],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings.length).toBe(2);
    expect(res.body.summary.matched).toBe(1);
    expect(res.body.summary.unmatched).toBe(1);
    expect(res.body.warnings.some((w: string) => /duplicate/i.test(w))).toBe(true);
    expect(res.body.warnings.some((w: string) => /unrecognized/i.test(w))).toBe(true);
    const unknown = res.body.mappings.find((m: { matched: boolean }) => !m.matched);
    expect(unknown.migrationComplexity).toBe("hard");
  });
});

describe("POST /api/analytics/qmc-scheduler-translate", () => {
  it("rejects empty cron", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({ cron: "" });
    expect(res.status).toBe(400);
  });
  it("translates daily cron to Dataset Refresh recommendation", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({
      cron: "0 6 * * *", triggerType: "reload",
    });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.cronDescription).toBe("Daily at 6:00");
    expect(res.body.refreshesPerDay).toBe(1);
    expect(res.body.recommendation.target).toBe("Dataset Refresh");
  });
  it("flags Pro-limit breach for high-frequency cron and recommends ADF", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({
      cron: "*/15 * * * *", triggerType: "reload",
    });
    expect(res.status).toBe(200);
    expect(res.body.refreshesPerDay).toBe(96);
    expect(res.body.note).toContain("Pro");
    expect(res.body.warnings.some((w: string) => /Pro/.test(w))).toBe(true);
    expect(res.body.recommendation.target).toBe("ADF Pipeline");
  });
  it("shifts hour by timezone delta for fixed-hour cron", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({
      cron: "0 6 * * *", sourceTimezone: "UTC", targetTimezone: "America/New_York",
    });
    expect(res.status).toBe(200);
    expect(res.body.timezoneShift).toBeDefined();
    expect(res.body.timezoneShift.deltaHours).toBe(-5);
    expect(res.body.timezoneShift.shiftedCron).toBe("0 1 * * *");
    expect(res.body.timezoneShift.shiftedDescription).toBe("Daily at 1:00");
  });
  it("recommends Azure AD Sync for usersync trigger", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({
      cron: "0 */4 * * *", triggerType: "usersync",
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendation.target).toBe("Azure AD Sync");
  });
  it("returns valid=false for malformed cron", async () => {
    const res = await request(app).post("/api/analytics/qmc-scheduler-translate").send({
      cron: "not a real cron",
    });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.recommendation.target).toBe("Manual Review");
  });
});

describe("POST /api/analytics/geoanalytics-convert", () => {
  it("rejects empty inputData", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({ sourceFormat: "wkt", inputData: "" });
    expect(res.status).toBe(400);
  });
  it("converts WKT POINT to lat/long with summary counts", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({
      sourceFormat: "wkt",
      inputData: "POINT(-122.4194 37.7749)\nPOINT(-122.0 37.0)",
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.pointCount).toBe(2);
    expect(res.body.summary.totalGeometries).toBe(2);
    expect(res.body.convertedData).toContain("Latitude: 37.7749");
    expect(res.body.convertedData).toContain("Longitude: -122.4194");
  });
  it("flags POLYGON with TopoJSON warning", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({
      sourceFormat: "wkt",
      inputData: "POLYGON((-122 37, -121 37, -121 38, -122 38, -122 37))",
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.polygonCount).toBe(1);
    expect(res.body.warnings.some((w: string) => /TopoJSON/i.test(w))).toBe(true);
  });
  it("parses GeoJSON FeatureCollection and emits Power Query M", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({
      sourceFormat: "geojson",
      inputData: JSON.stringify({
        type: "FeatureCollection",
        features: [
          { type: "Feature", geometry: { type: "Point", coordinates: [-122, 37] }, properties: {} },
          { type: "Feature", geometry: { type: "Polygon", coordinates: [] }, properties: {} },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.pointCount).toBe(1);
    expect(res.body.summary.polygonCount).toBe(1);
    expect(res.body.targetFormat).toMatch(/Power Query/);
    expect(res.body.convertedData).toContain("Json.Document");
  });
  it("returns invalid-GeoJSON warning on malformed JSON", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({
      sourceFormat: "geojson",
      inputData: "{ not valid json",
    });
    expect(res.status).toBe(200);
    expect(res.body.warnings.some((w: string) => /Invalid GeoJSON/.test(w))).toBe(true);
  });
  it("filters layer recommendations when layerType provided", async () => {
    const res = await request(app).post("/api/analytics/geoanalytics-convert").send({
      sourceFormat: "latlong",
      inputData: "Latitude, Longitude",
      layerType: "Point",
    });
    expect(res.status).toBe(200);
    expect(res.body.layerRecommendations.length).toBe(1);
    expect(res.body.layerRecommendations[0].qlikLayer).toBe("Point Layer");
  });
});

describe("POST /api/analytics/qmc-security-rules-translate", () => {
  it("rejects empty rules", async () => {
    const res = await request(app).post("/api/analytics/qmc-security-rules-translate").send({ rules: [] });
    expect(res.status).toBe(400);
  });
  it("maps stream rule to workspace + RLS recommendation", async () => {
    const res = await request(app).post("/api/analytics/qmc-security-rules-translate").send({
      rules: [{
        name: "Finance Stream",
        category: "stream",
        resourceFilter: "Stream_Finance",
        conditions: [{ userAttribute: "department", value: "Finance" }],
        actions: ["read", "export"],
        status: "enabled",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.workspaceMappings.length).toBe(1);
    expect(res.body.workspaceMappings[0].recommendedRole).toBe("Viewer");
    expect(res.body.workspaceMappings[0].mappingStatus).toBe("direct");
    expect(res.body.workspaceMappings[0].workspaceName).toContain("Finance");
    expect(res.body.rlsRecommendations.length).toBe(1);
    expect(res.body.rlsRecommendations[0].daxFilter).toContain("USERPRINCIPALNAME");
  });
  it("infers Admin role when delete+change_role+change_owner present", async () => {
    const res = await request(app).post("/api/analytics/qmc-security-rules-translate").send({
      rules: [{
        name: "Root Admin",
        category: "stream",
        resourceFilter: "*",
        conditions: [{ userAttribute: "roles", value: "RootAdmin" }],
        actions: ["read", "create", "update", "delete", "export", "publish", "change_owner", "change_role"],
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.workspaceMappings[0].recommendedRole).toBe("Admin");
    expect(res.body.gapAnalysis.some((g: { reason: string }) => /Wildcard/.test(g.reason))).toBe(true);
  });
  it("flags load_balancing as no_equivalent gap", async () => {
    const res = await request(app).post("/api/analytics/qmc-security-rules-translate").send({
      rules: [{
        name: "LB Rule",
        category: "load_balancing",
        resourceFilter: "Node1",
        conditions: [],
        actions: ["read"],
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.workspaceMappings[0].mappingStatus).toBe("no_equivalent");
    expect(res.body.gapAnalysis.length).toBeGreaterThan(0);
  });
  it("skips disabled rules and counts compliance progress", async () => {
    const res = await request(app).post("/api/analytics/qmc-security-rules-translate").send({
      rules: [
        { name: "Disabled", category: "stream", resourceFilter: "X", conditions: [], actions: ["read"], status: "disabled" },
        { name: "Active", category: "stream", resourceFilter: "Y", conditions: [{ group: "G1" }], actions: ["read"], status: "enabled" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.workspaceMappings.length).toBe(1);
    expect(res.body.summary.enabledRules).toBe(1);
    expect(res.body.summary.totalRules).toBe(2);
    expect(res.body.complianceProgress.find((c: { category: string }) => c.category === "Identity")?.addressed).toBeGreaterThan(0);
  });
});

describe("POST /api/analytics/sensitivity-labels-map", () => {
  it("rejects empty sectionAccessRows", async () => {
    const res = await request(app).post("/api/analytics/sensitivity-labels-map").send({ sectionAccessRows: [] });
    expect(res.status).toBe(400);
  });
  it("assigns Highly Confidential to ADMIN access", async () => {
    const res = await request(app).post("/api/analytics/sensitivity-labels-map").send({
      sectionAccessRows: ["ACCESS = ADMIN"],
      industry: "general",
    });
    expect(res.status).toBe(200);
    expect(res.body.assignments[0].level).toBe(4);
    expect(res.body.assignments[0].recommendedLabelName).toMatch(/Highly Confidential/);
    expect(res.body.summary.highestLevelAssigned).toBe(4);
  });
  it("uses healthcare hierarchy when industry=healthcare", async () => {
    const res = await request(app).post("/api/analytics/sensitivity-labels-map").send({
      sectionAccessRows: ["OMIT Field = 'SSN'"],
      industry: "healthcare",
    });
    expect(res.status).toBe(200);
    expect(res.body.industry).toBe("healthcare");
    expect(res.body.assignments[0].recommendedLabelName).toMatch(/PHI/);
    expect(res.body.summary.regulations).toContain("HITECH");
  });
  it("picks the highest-level pattern when multiple match a row", async () => {
    const res = await request(app).post("/api/analytics/sensitivity-labels-map").send({
      sectionAccessRows: ["GROUP('Finance') AND ACCESS = USER"],
    });
    expect(res.status).toBe(200);
    expect(res.body.assignments[0].level).toBe(4);
  });
  it("flags unmatched rows with default level=2 and tracks them", async () => {
    const res = await request(app).post("/api/analytics/sensitivity-labels-map").send({
      sectionAccessRows: ["totally unknown access pattern"],
    });
    expect(res.status).toBe(200);
    expect(res.body.unmatchedAccessRows.length).toBe(1);
    expect(res.body.assignments[0].level).toBe(2);
    expect(res.body.assignments[0].matchedPattern).toBeNull();
    expect(res.body.summary.unmatched).toBe(1);
  });
});

describe("POST /api/analytics/qlikview-script-analyze", () => {
  it("rejects empty script with 400", async () => {
    const res = await request(app).post("/api/analytics/qlikview-script-analyze").send({ script: "" });
    expect(res.status).toBe(400);
  });

  it("flags OLEDB and absolute path as critical", async () => {
    const script = `OLEDB CONNECT TO 'mydb';\nLOAD * FROM C:\\data\\file.csv;`;
    const res = await request(app).post("/api/analytics/qlikview-script-analyze").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.summary.critical).toBeGreaterThanOrEqual(2);
    const types = res.body.issues.map((i: { type: string }) => i.type);
    expect(types).toContain("oledb");
    expect(types).toContain("syntax");
  });

  it("flags QVUser/DocumentPath as warnings (legacy_function)", async () => {
    const script = `LET vUser = QVUser();\nLET vPath = DocumentPath();`;
    const res = await request(app).post("/api/analytics/qlikview-script-analyze").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.summary.warning).toBeGreaterThanOrEqual(2);
    expect(res.body.uniqueSuggestions.some((s: string) => s.includes("OSUser"))).toBe(true);
  });

  it("returns empty issues for clean Qlik Sense script", async () => {
    const script = `LOAD * FROM [lib://Data/file.qvd] (qvd);\nLOAD CustomerID FROM [lib://Data/customer.qvd] (qvd);`;
    const res = await request(app).post("/api/analytics/qlikview-script-analyze").send({ script });
    expect(res.status).toBe(200);
    expect(res.body.summary.total).toBe(0);
  });
});

describe("POST /api/analytics/workspace-suggest", () => {
  it("rejects empty input with 400", async () => {
    const res = await request(app).post("/api/analytics/workspace-suggest").send({ streams: [], apps: [] });
    expect(res.status).toBe(400);
  });

  it("assigns premium capacity for highly-confidential apps", async () => {
    const res = await request(app)
      .post("/api/analytics/workspace-suggest")
      .send({
        streams: [{ id: "s1", name: "Clinical", department: "Clinical", userCount: 50, securityRules: ["Nurses"] }],
        apps: [{ id: "a1", name: "Patient Care", streamId: "s1", dataSensitivity: "highly-confidential", complexity: "medium" }],
      });
    expect(res.status).toBe(200);
    expect(res.body.workspaces[0].capacityType).toBe("premium");
    expect(res.body.workspaces[0].sensitivityLabel).toBe("highly-confidential");
    expect(res.body.workspaces[0].datasetSharingEnabled).toBe(false);
    expect(res.body.summary.premiumCount).toBe(1);
  });

  it("assigns ppu for high-complexity or >100 users", async () => {
    const res = await request(app)
      .post("/api/analytics/workspace-suggest")
      .send({
        streams: [{ id: "s1", name: "Finance", department: "Finance", userCount: 150, securityRules: ["Team", "Auditors"] }],
        apps: [{ id: "a1", name: "Revenue", streamId: "s1", dataSensitivity: "confidential", complexity: "low", refreshFrequency: "daily" }],
      });
    expect(res.status).toBe(200);
    expect(res.body.workspaces[0].capacityType).toBe("ppu");
  });

  it("detects circular dependencies as critical", async () => {
    const res = await request(app)
      .post("/api/analytics/workspace-suggest")
      .send({
        streams: [{ id: "s1", name: "X", securityRules: ["R1"] }],
        apps: [
          { id: "a1", name: "A1", streamId: "s1", dependencies: ["a2"] },
          { id: "a2", name: "A2", streamId: "s1", dependencies: ["a1"] },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.summary.criticalIssues).toBeGreaterThanOrEqual(1);
    expect(res.body.validationIssues.some((v: { type: string }) => v.type === "circular-dependency")).toBe(true);
  });

  it("flags orphaned apps with unknown stream", async () => {
    const res = await request(app)
      .post("/api/analytics/workspace-suggest")
      .send({
        streams: [{ id: "s1", name: "X", securityRules: ["R1"] }],
        apps: [
          { id: "a1", name: "A1", streamId: "s1" },
          { id: "a2", name: "Orphan", streamId: "s99" },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.summary.orphanedAppCount).toBe(1);
    expect(res.body.validationIssues.some((v: { type: string }) => v.type === "missing-stream")).toBe(true);
  });

  it("warns when stream has no security rules", async () => {
    const res = await request(app)
      .post("/api/analytics/workspace-suggest")
      .send({
        streams: [{ id: "s1", name: "X" }],
        apps: [{ id: "a1", name: "A1", streamId: "s1" }],
      });
    expect(res.status).toBe(200);
    expect(res.body.validationIssues.some((v: { type: string }) => v.type === "no-security-rules")).toBe(true);
  });
});

describe("POST /api/analytics/rollback-plan-build", () => {
  it("rejects missing projectName with 400", async () => {
    const res = await request(app).post("/api/analytics/rollback-plan-build").send({});
    expect(res.status).toBe(400);
  });

  it("returns default plan with summary when only projectName given", async () => {
    const res = await request(app).post("/api/analytics/rollback-plan-build").send({ projectName: "Migration X" });
    expect(res.status).toBe(200);
    expect(res.body.projectName).toBe("Migration X");
    expect(res.body.triggers.length).toBe(8);
    expect(res.body.steps.length).toBe(14);
    expect(res.body.summary.totalTriggers).toBe(8);
    expect(res.body.summary.autoRollbackCount).toBeGreaterThan(0);
    expect(res.body.summary.estimatedDurationHuman).toMatch(/^~\d+h \d+m$/);
    expect(res.body.phaseBreakdown.length).toBeGreaterThanOrEqual(4);
  });

  it("recommends warning when no auto-rollback configured", async () => {
    const res = await request(app)
      .post("/api/analytics/rollback-plan-build")
      .send({
        projectName: "Plan",
        triggers: [
          { category: "X", trigger: "Y", severity: "critical", threshold: "1%", autoRollback: false },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.summary.autoRollbackCount).toBe(0);
    expect(res.body.recommendations.some((r: { id: string }) => r.id === "rec-no-auto")).toBe(true);
    expect(res.body.recommendations.some((r: { id: string }) => r.id === "rec-critical-manual")).toBe(true);
  });

  it("warns when missing required phases", async () => {
    const res = await request(app)
      .post("/api/analytics/rollback-plan-build")
      .send({
        projectName: "Plan",
        steps: [
          { order: 1, phase: "Detection", action: "Detect", responsible: "Lead", duration: "5 min", verification: "OK" },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: { message: string }) => r.message.includes("Authorization"))).toBe(true);
    expect(res.body.recommendations.some((r: { message: string }) => r.message.includes("Execution"))).toBe(true);
  });

  it("computes estimatedDurationMinutes using hours conversion", async () => {
    const res = await request(app)
      .post("/api/analytics/rollback-plan-build")
      .send({
        projectName: "Plan",
        steps: [
          { order: 1, phase: "Detection", action: "Detect", responsible: "Lead", duration: "5 min", verification: "OK" },
          { order: 2, phase: "Authorization", action: "Approve", responsible: "Lead", duration: "2 hours", verification: "OK" },
          { order: 3, phase: "Execution", action: "Run", responsible: "Lead", duration: "30 min", verification: "OK" },
          { order: 4, phase: "Verification", action: "Check", responsible: "Lead", duration: "1 hour", verification: "OK" },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.summary.estimatedDurationMinutes).toBe(5 + 120 + 30 + 60);
  });
});

// =============================================================================
// Wave 10 — readiness-score / timeline-generate / cicd-template-validate
// =============================================================================

describe("POST /api/analytics/readiness-score", () => {
  it("400s when answers is missing", async () => {
    const res = await request(app).post("/api/analytics/readiness-score").send({});
    expect(res.status).toBe(400);
  });

  it("returns zero overall when no answers provided", async () => {
    const res = await request(app)
      .post("/api/analytics/readiness-score")
      .send({ answers: {} });
    expect(res.status).toBe(200);
    expect(res.body.overallScore).toBe(0);
    expect(res.body.readinessLevel).toBe("needs_work");
    expect(res.body.summary.answeredQuestions).toBe(0);
    expect(res.body.summary.totalQuestions).toBe(18);
    expect(res.body.categoryResults).toHaveLength(6);
  });

  it("scores all-100 answers as excellent", async () => {
    const answers: Record<string, number> = {};
    for (const q of [
      "dq1", "dq2", "dq3", "tr1", "tr2", "tr3",
      "inf1", "inf2", "inf3", "gov1", "gov2", "gov3",
      "st1", "st2", "st3", "tc1", "tc2", "tc3",
    ]) {
      answers[q] = 100;
    }
    const res = await request(app)
      .post("/api/analytics/readiness-score")
      .send({ answers });
    expect(res.status).toBe(200);
    expect(res.body.overallScore).toBe(100);
    expect(res.body.readinessLevel).toBe("excellent");
    expect(res.body.summary.completenessPct).toBe(100);
    for (const cat of res.body.categoryResults) {
      expect(cat.level).toBe("high");
      expect(cat.recommendations.length).toBeGreaterThan(0);
    }
  });

  it("flags low data-quality with low-tier recommendations", async () => {
    const res = await request(app)
      .post("/api/analytics/readiness-score")
      .send({ answers: { dq1: 0, dq2: 25, dq3: 0 } });
    expect(res.status).toBe(200);
    const dq = res.body.categoryResults.find((c: any) => c.id === "data-quality");
    expect(dq.level).toBe("low");
    expect(dq.recommendations).toContain("Conduct comprehensive data audit before migration");
    expect(res.body.topRecommendations.length).toBeGreaterThan(0);
    expect(res.body.topRecommendations[0].categoryId).toBe("data-quality");
  });

  it("clamps out-of-range answers and rejects via zod when out of bounds", async () => {
    const res = await request(app)
      .post("/api/analytics/readiness-score")
      .send({ answers: { dq1: 999 } });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/timeline-generate", () => {
  it("400s on missing fields", async () => {
    const res = await request(app)
      .post("/api/analytics/timeline-generate")
      .send({ projectName: "X" });
    expect(res.status).toBe(400);
  });

  it("returns 7 phases with milestones for a medium baseline", async () => {
    const res = await request(app)
      .post("/api/analytics/timeline-generate")
      .send({
        projectName: "ExampleHealth",
        startDate: "2026-01-01",
        totalApps: 100,
        complexity: "medium",
        teamSize: 4,
        parallelStreams: 2,
      });
    expect(res.status).toBe(200);
    expect(res.body.phases).toHaveLength(7);
    expect(res.body.milestones).toHaveLength(7);
    expect(res.body.multipliers.complexity).toBe(1);
    expect(res.body.multipliers.team).toBe(1);
    expect(res.body.multipliers.apps).toBe(1);
    expect(res.body.summary.totalTasks).toBe(35);
    expect(res.body.summary.totalWeeks).toBeGreaterThan(0);
    expect(res.body.summary.estimatedEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("scales up for high complexity + many apps", async () => {
    const res = await request(app)
      .post("/api/analytics/timeline-generate")
      .send({
        projectName: "Big",
        startDate: "2026-01-01",
        totalApps: 1000,
        complexity: "high",
        teamSize: 4,
        parallelStreams: 2,
      });
    expect(res.status).toBe(200);
    expect(res.body.multipliers.complexity).toBe(1.5);
    expect(res.body.multipliers.apps).toBe(10);
    expect(res.body.summary.totalWeeks).toBeGreaterThan(100);
  });

  it("scales down with bigger team via team multiplier floor 0.5", async () => {
    const res = await request(app)
      .post("/api/analytics/timeline-generate")
      .send({
        projectName: "Lean",
        startDate: "2026-01-01",
        totalApps: 50,
        complexity: "low",
        teamSize: 20,
        parallelStreams: 4,
      });
    expect(res.status).toBe(200);
    expect(res.body.multipliers.team).toBe(0.5);
  });

  it("rejects malformed startDate", async () => {
    const res = await request(app)
      .post("/api/analytics/timeline-generate")
      .send({
        projectName: "X",
        startDate: "01/01/2026",
        totalApps: 100,
        complexity: "medium",
        teamSize: 4,
        parallelStreams: 2,
      });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/cicd-template-validate", () => {
  const baseConfig = {
    platform: "azure-devops" as const,
    pipelineType: "dataset" as const,
    stages: ["build", "test", "deploy"] as const,
    workspaceName: "MyWorkspace",
    environment: "production",
    enablePreDeployScript: true,
    enablePostDeployScript: true,
    preDeployScript: "echo pre",
    postDeployScript: "echo post",
  };

  it("400s on invalid platform", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({ ...baseConfig, platform: "jenkins" });
    expect(res.status).toBe(400);
  });

  it("returns azure-devops defaults with all stages clean", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send(baseConfig);
    expect(res.status).toBe(200);
    expect(res.body.filename).toBe("azure-pipelines.yml");
    expect(res.body.filePath).toBe("azure-pipelines.yml");
    expect(res.body.requiredSecrets).toHaveLength(4);
    expect(res.body.summary.hasBuild).toBe(true);
    expect(res.body.summary.hasTest).toBe(true);
    expect(res.body.summary.hasDeploy).toBe(true);
    expect(res.body.summary.estimatedRunMinutes).toBe(16);
    expect(res.body.validationIssues).toEqual([]);
  });

  it("flags missing-test + missing-build warnings when only deploy", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({ ...baseConfig, stages: ["deploy"] });
    expect(res.status).toBe(200);
    const ids = res.body.validationIssues.map((i: any) => i.id);
    expect(ids).toContain("missing-build");
    expect(ids).toContain("missing-test");
    expect(res.body.recommendations).toContain(
      "Add a Build stage to validate Power BI artifacts before deployment.",
    );
  });

  it("flags no-deploy as critical", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({ ...baseConfig, stages: ["build", "test"] });
    expect(res.status).toBe(200);
    const noDeploy = res.body.validationIssues.find((i: any) => i.id === "no-deploy");
    expect(noDeploy.severity).toBe("critical");
  });

  it("returns github-actions filename + path", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({ ...baseConfig, platform: "github-actions" });
    expect(res.status).toBe(200);
    expect(res.body.filename).toBe("deploy-powerbi.yml");
    expect(res.body.filePath).toBe(".github/workflows/deploy-powerbi.yml");
  });

  it("returns gitlab-ci filename and recommends fabric capacity", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({
        ...baseConfig,
        platform: "gitlab-ci",
        pipelineType: "fabric-workspace",
      });
    expect(res.status).toBe(200);
    expect(res.body.filename).toBe(".gitlab-ci.yml");
    expect(res.body.recommendations.some((r: string) => r.includes("Fabric"))).toBe(true);
  });

  it("recommends pre/post-deploy scripts for production when disabled", async () => {
    const res = await request(app)
      .post("/api/analytics/cicd-template-validate")
      .send({
        ...baseConfig,
        environment: "production",
        enablePreDeployScript: false,
        enablePostDeployScript: false,
      });
    expect(res.status).toBe(200);
    expect(
      res.body.recommendations.some((r: string) => r.includes("pre-deploy script")),
    ).toBe(true);
    expect(
      res.body.recommendations.some((r: string) => r.includes("post-deploy script")),
    ).toBe(true);
  });
});

describe("POST /api/analytics/dataflow-decision (Wave 11)", () => {
  it("returns a recommendation with full answer set", async () => {
    const answers: Record<string, string> = {
      dv1: "very-large", dv2: "complex", ru1: "enterprise", ru2: "org-wide",
      tc1: "large", tc2: "coe", rf1: "hourly", rf2: "critical",
      gov1: "regulated", gov2: "auditable", prem1: "yes", prem2: "using",
      trans1: "mixed", trans2: "always",
    };
    const res = await request(app).post("/api/analytics/dataflow-decision").send({ answers });
    expect(res.status).toBe(200);
    expect(res.body.recommendation).toBe("dataflow-dataset");
    expect(res.body.isComplete).toBe(true);
    expect(res.body.confidence).toBeGreaterThan(0);
    expect(res.body.scores["dataflow-dataset"]).toBeGreaterThan(0);
  });

  it("recommends dataset-only for small/simple/individual scenario", async () => {
    const answers: Record<string, string> = {
      dv1: "small", dv2: "simple", ru1: "single", ru2: "no",
      tc1: "individual", tc2: "self-service", rf1: "weekly", rf2: "no",
      gov1: "minimal", gov2: "no", prem1: "no", prem2: "no",
      trans1: "powerbi", trans2: "no",
    };
    const res = await request(app).post("/api/analytics/dataflow-decision").send({ answers });
    expect(res.status).toBe(200);
    expect(res.body.recommendation).toBe("dataset-only");
  });

  it("returns isComplete=false and warning when partial", async () => {
    const res = await request(app).post("/api/analytics/dataflow-decision").send({ answers: { dv1: "small" } });
    expect(res.status).toBe(200);
    expect(res.body.isComplete).toBe(false);
    expect(res.body.warnings.length).toBeGreaterThan(0);
  });

  it("rejects invalid body", async () => {
    const res = await request(app).post("/api/analytics/dataflow-decision").send({ answers: "not-an-object" });
    expect(res.status).toBe(400);
  });

  it("favors DirectQuery on real-time refresh", async () => {
    const answers: Record<string, string> = {
      dv1: "very-large", dv2: "moderate", ru1: "many", ru2: "yes",
      tc1: "medium", tc2: "it-central", rf1: "realtime", rf2: "required",
      gov1: "standard", gov2: "detailed", prem1: "yes", prem2: "planned",
      trans1: "mixed", trans2: "often",
    };
    const res = await request(app).post("/api/analytics/dataflow-decision").send({ answers });
    expect(res.status).toBe(200);
    expect(res.body.scores["dataflow-directquery"]).toBeGreaterThanOrEqual(40);
  });
});

describe("POST /api/analytics/composite-model (Wave 11)", () => {
  const baseSource = {
    sourceType: "sql_server",
    queryComplexity: "moderate" as const,
    latencyRequirement: "fast" as const,
    freshnessRequirement: "daily" as const,
  };

  it("recommends Import for small dimension table", async () => {
    const res = await request(app).post("/api/analytics/composite-model").send({
      dataSources: [{ ...baseSource, tableName: "DimCustomer", dataVolume: "small", updateFrequency: "daily" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations[0].recommendedMode).toBe("Import");
    expect(res.body.summary.importCount).toBe(1);
  });

  it("recommends DirectQuery for very_large + real_time", async () => {
    const res = await request(app).post("/api/analytics/composite-model").send({
      dataSources: [{ ...baseSource, tableName: "FactSales", dataVolume: "very_large", updateFrequency: "real_time", freshnessRequirement: "real_time" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations[0].recommendedMode).toBe("DirectQuery");
    expect(res.body.recommendations[0].performanceImpact).toBe("High");
  });

  it("flags composite mode when modes diverge across tables", async () => {
    const res = await request(app).post("/api/analytics/composite-model").send({
      dataSources: [
        { ...baseSource, tableName: "DimDate", dataVolume: "small", updateFrequency: "static" },
        { ...baseSource, tableName: "FactBig", dataVolume: "massive", updateFrequency: "real_time", freshnessRequirement: "real_time" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.summary.isCompositeRecommended).toBe(true);
    expect(res.body.summary.totalTables).toBe(2);
  });

  it("warns on Oracle DirectQuery query folding", async () => {
    const res = await request(app).post("/api/analytics/composite-model").send({
      dataSources: [{ ...baseSource, sourceType: "oracle", tableName: "FactBig", dataVolume: "very_large", updateFrequency: "real_time", freshnessRequirement: "real_time" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations[0].warnings.some((w: string) => w.toLowerCase().includes("oracle"))).toBe(true);
  });

  it("rejects empty dataSources array", async () => {
    const res = await request(app).post("/api/analytics/composite-model").send({ dataSources: [] });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/direct-discovery-mapping (Wave 11)", () => {
  it("maps Direct Discovery + ODBC + OLE DB connections", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [
        { id: "1", name: "Sales_DD", type: "Direct Discovery", sourceSystem: "SQL Server", status: "active" },
        { id: "2", name: "Cust_ODBC", type: "ODBC", sourceSystem: "Oracle", status: "active" },
        { id: "3", name: "Legacy", type: "OLE DB", sourceSystem: "DB2", status: "deprecated" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings).toHaveLength(3);
    expect(res.body.summary.directDiscovery).toBe(1);
    expect(res.body.summary.odbc).toBe(1);
    expect(res.body.summary.oleDb).toBe(1);
    expect(res.body.summary.deprecatedCount).toBe(1);
    expect(res.body.gatewayRequired).toBe(true);
  });

  it("transforms SQLOLEDB connection string to native format", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [{
        id: "1", name: "Sales", type: "OLE DB", sourceSystem: "SQL Server", status: "active",
        connectionString: "Provider=SQLOLEDB;Data Source=PROD-DB;Initial Catalog=SalesDB;Integrated Security=SSPI",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings[0].transformedConnectionString).toContain("Server=PROD-DB");
    expect(res.body.mappings[0].transformedConnectionString).toContain("Database=SalesDB");
  });

  it("flags deprecated connections as low priority", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [{ id: "1", name: "Old", type: "OLE DB", sourceSystem: "DB2", status: "deprecated" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings[0].priority).toBe("low");
    expect(res.body.mappings[0].warnings.some((w: string) => w.toLowerCase().includes("deprecated"))).toBe(true);
  });

  it("flags Direct Discovery + active as high priority with DirectQuery target", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [{ id: "1", name: "DD1", type: "Direct Discovery", sourceSystem: "SQL Server", status: "active" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings[0].priority).toBe("high");
    expect(res.body.mappings[0].recommendedMode).toBe("DirectQuery");
    expect(res.body.mappings[0].gatewayRequired).toBe(true);
    expect(res.body.summary.highPriority).toBeGreaterThanOrEqual(1);
  });

  it("rejects invalid connection type", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [{ id: "1", name: "x", type: "WeirdProtocol", sourceSystem: "X", status: "active" }],
    });
    expect(res.status).toBe(400);
  });

  it("uses generic connector for unknown source system", async () => {
    const res = await request(app).post("/api/analytics/direct-discovery-mapping").send({
      connections: [{ id: "1", name: "Unknown", type: "ODBC", sourceSystem: "ExoticDB", status: "active" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.mappings[0].targetConnector.toLowerCase()).toContain("generic");
  });
});

describe("POST /api/analytics/extension-inventory (Wave 12)", () => {
  const sample = (over: Partial<{ id: string; name: string; category: any; complexity: any; replacementType: any; usageCount: number; migrationEffort: number; }>) => ({
    id: "e1", name: "ext", category: "visualization" as const, usageCount: 10,
    complexity: "low" as const, replacementType: "native" as const, migrationEffort: 4,
    ...over,
  });

  it("aggregates totals and effort", async () => {
    const res = await request(app).post("/api/analytics/extension-inventory").send({
      extensions: [
        sample({ id: "1", category: "visualization", complexity: "low", replacementType: "native", migrationEffort: 4 }),
        sample({ id: "2", category: "sse", complexity: "critical", replacementType: "custom", migrationEffort: 40 }),
        sample({ id: "3", category: "security", complexity: "high", replacementType: "native", migrationEffort: 16 }),
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.totalExtensions).toBe(3);
    expect(res.body.totalEffortHours).toBe(60);
    expect(res.body.totalEffortDays).toBe(7.5);
    expect(res.body.criticalCount).toBe(1);
    expect(res.body.byCategory.sse).toBe(1);
    expect(res.body.byReplacementType.custom).toBe(1);
  });

  it("flags SSE and custom-replacement recommendations", async () => {
    const res = await request(app).post("/api/analytics/extension-inventory").send({
      extensions: [sample({ id: "1", category: "sse", complexity: "critical", replacementType: "custom", migrationEffort: 60 })],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("sse"))).toBe(true);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("custom"))).toBe(true);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("critical"))).toBe(true);
  });

  it("warns when total effort exceeds 200h", async () => {
    const exts = Array.from({ length: 10 }, (_, i) => sample({ id: String(i), migrationEffort: 30 }));
    const res = await request(app).post("/api/analytics/extension-inventory").send({ extensions: exts });
    expect(res.status).toBe(200);
    expect(res.body.totalEffortHours).toBe(300);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("waves"))).toBe(true);
  });

  it("recommends inventory completeness for empty list", async () => {
    const res = await request(app).post("/api/analytics/extension-inventory").send({ extensions: [] });
    expect(res.status).toBe(200);
    expect(res.body.totalExtensions).toBe(0);
    expect(res.body.recommendations[0].toLowerCase()).toContain("inventory completeness");
  });

  it("rejects bad enum values", async () => {
    const res = await request(app).post("/api/analytics/extension-inventory").send({
      extensions: [{ ...sample({}), category: "xyz" }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/deployment-pipelines (Wave 12)", () => {
  const validPlan = {
    workspaceMappings: [{ qlikStreamName: "Finance", devWorkspace: "fin-dev", testWorkspace: "fin-test", prodWorkspace: "fin-prod" }],
    stages: [
      { name: "Dev", environment: "development" as const, workspace: "fin-dev", approvers: [], autoApprove: true, deploymentType: "auto" as const },
      { name: "Test", environment: "test" as const, workspace: "fin-test", approvers: ["qa@x.com"], autoApprove: false, deploymentType: "scheduled" as const },
      { name: "Prod", environment: "production" as const, workspace: "fin-prod", approvers: ["mgr@x.com"], autoApprove: false, deploymentType: "manual" as const },
    ],
    approvalWorkflows: [{ stageName: "Prod", approverRole: "Business Owner", approverEmail: "mgr@x.com" }],
    deploymentRules: [{ name: "ProdRule", triggerType: "manual" as const, rollbackEnabled: true, rollbackTimeoutMinutes: 30 }],
    dataSources: [{ sourceName: "SalesDB", devConnection: "dev.sql", testConnection: "test.sql", prodConnection: "prod.sql", dataType: "sql" as const }],
  };

  it("produces markdown with no critical issues for valid plan", async () => {
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(validPlan);
    expect(res.status).toBe(200);
    expect(res.body.markdown).toContain("Deployment Pipeline Plan");
    expect(res.body.markdown).toContain("Finance");
    expect(res.body.validationIssues.filter((i: any) => i.severity === "critical")).toEqual([]);
    expect(res.body.estimatedRolloutDays).toBeGreaterThan(0);
  });

  it("flags auto-approve on production as critical", async () => {
    const plan = { ...validPlan, stages: validPlan.stages.map((s) => s.environment === "production" ? { ...s, autoApprove: true } : s) };
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(plan);
    expect(res.status).toBe(200);
    expect(res.body.validationIssues.some((i: any) => i.id === "prod-auto-approve" && i.severity === "critical")).toBe(true);
  });

  it("flags missing prod connection on data source", async () => {
    const plan = { ...validPlan, dataSources: [{ ...validPlan.dataSources[0], prodConnection: "" }] };
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(plan);
    expect(res.status).toBe(200);
    expect(res.body.validationIssues.some((i: any) => i.id.startsWith("ds-no-prod-"))).toBe(true);
  });

  it("flags rollback disabled on rule", async () => {
    const plan = { ...validPlan, deploymentRules: [{ ...validPlan.deploymentRules[0], rollbackEnabled: false }] };
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(plan);
    expect(res.status).toBe(200);
    expect(res.body.validationIssues.some((i: any) => i.id.includes("no-rollback"))).toBe(true);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("rollback"))).toBe(true);
  });

  it("recommends 3-stage pipeline when fewer", async () => {
    const plan = { ...validPlan, stages: [validPlan.stages[2]] };
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(plan);
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.includes("3 stages"))).toBe(true);
  });

  it("rejects body with bad enum environment", async () => {
    const plan = { ...validPlan, stages: [{ ...validPlan.stages[0], environment: "staging" }] };
    const res = await request(app).post("/api/analytics/deployment-pipelines").send(plan);
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/sla-summary (Wave 12)", () => {
  const baseInput = () => ({
    slaMetrics: [
      { id: "1", name: "Uptime", status: "healthy" as const },
      { id: "2", name: "Latency", status: "warning" as const },
    ],
    refreshSlas: [
      { id: "1", datasetName: "DS1", status: "success" as const, successRate: 99 },
      { id: "2", datasetName: "DS2", status: "failed" as const, successRate: 70 },
    ],
    incidents: [
      { id: "1", severity: "critical" as const, status: "open" as const, detectedAt: "2026-01-01T00:00:00Z", resolvedAt: null },
      { id: "2", severity: "medium" as const, status: "resolved" as const, detectedAt: "2026-01-01T00:00:00Z", resolvedAt: "2026-01-01T01:30:00Z" },
    ],
  });

  it("computes counts, MTTR, and overall status critical", async () => {
    const res = await request(app).post("/api/analytics/sla-summary").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.totalSlas).toBe(2);
    expect(res.body.healthyCount).toBe(1);
    expect(res.body.warningCount).toBe(1);
    expect(res.body.failedRefreshes).toBe(1);
    expect(res.body.openIncidents).toBe(1);
    expect(res.body.criticalIncidents).toBe(1);
    expect(res.body.mttrMinutes).toBe(90);
    expect(res.body.overallStatus).toBe("critical");
  });

  it("returns healthy status with all-green inputs", async () => {
    const res = await request(app).post("/api/analytics/sla-summary").send({
      slaMetrics: [{ id: "1", name: "X", status: "healthy" }],
      refreshSlas: [{ id: "1", datasetName: "DS", status: "success", successRate: 100 }],
      incidents: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.overallStatus).toBe("healthy");
    expect(res.body.complianceRate).toBe(100);
    expect(res.body.mttrMinutes).toBeNull();
    expect(res.body.recommendations[0].toLowerCase()).toContain("within targets");
  });

  it("returns warning status when only warnings present", async () => {
    const res = await request(app).post("/api/analytics/sla-summary").send({
      slaMetrics: [{ id: "1", name: "X", status: "warning" }],
      refreshSlas: [{ id: "1", datasetName: "DS", status: "success", successRate: 100 }],
      incidents: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.overallStatus).toBe("warning");
  });

  it("recommends MTTR review when above 60 minutes", async () => {
    const res = await request(app).post("/api/analytics/sla-summary").send({
      slaMetrics: [{ id: "1", name: "X", status: "healthy" }],
      refreshSlas: [],
      incidents: [{ id: "1", severity: "high", status: "resolved", detectedAt: "2026-01-01T00:00:00Z", resolvedAt: "2026-01-01T03:00:00Z" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.mttrMinutes).toBe(180);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("mean time to recovery"))).toBe(true);
  });

  it("rejects malformed payload", async () => {
    const res = await request(app).post("/api/analytics/sla-summary").send({ slaMetrics: "not-an-array", refreshSlas: [], incidents: [] });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/alert-migration (Wave 13)", () => {
  const baseAlert = {
    name: "Sales Alert",
    conditionExpression: "Sum(Sales) < 50000",
    triggerMeasure: "Sales",
    thresholdValue: "50000",
    recipients: "team@x.com",
    schedule: "Daily at 8:00 AM",
  };

  it("classifies simple threshold as Low complexity", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({ alerts: [baseAlert] });
    expect(res.status).toBe(200);
    expect(res.body.results[0].alertType).toBe("Threshold");
    expect(res.body.results[0].migrationComplexity).toBe("Low");
    expect(res.body.results[0].powerAutomateRequired).toBe(false);
    expect(res.body.summary.byComplexity.Low).toBe(1);
  });

  it("flags complex AND/OR conditions as High + Power Automate required", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({
      alerts: [{ ...baseAlert, conditionExpression: "Sum(A) > 100 AND Sum(B) < 50" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.results[0].alertType).toBe("Complex");
    expect(res.body.results[0].migrationComplexity).toBe("High");
    expect(res.body.results[0].powerAutomateRequired).toBe(true);
    expect(res.body.summary.powerAutomateRequired).toBe(1);
  });

  it("upgrades hourly schedule to require Power Automate", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({
      alerts: [{ ...baseAlert, schedule: "Every 4 hours" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.results[0].powerAutomateRequired).toBe(true);
    expect(res.body.results[0].limitations.some((l: string) => l.toLowerCase().includes("hour"))).toBe(true);
  });

  it("maps recipients without @ to company domain", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({
      alerts: [{ ...baseAlert, recipients: "alice, bob@x.com" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.results[0].recipientMapping[0].powerBIUser).toContain("@company.onmicrosoft.com");
    expect(res.body.results[0].recipientMapping[1].powerBIUser).toBe("bob@x.com");
  });

  it("returns inventory-completeness recommendation on empty input", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({ alerts: [] });
    expect(res.status).toBe(200);
    expect(res.body.summary.total).toBe(0);
    expect(res.body.recommendations[0].toLowerCase()).toContain("completeness");
  });

  it("rejects oversized condition expression", async () => {
    const res = await request(app).post("/api/analytics/alert-migration").send({
      alerts: [{ ...baseAlert, conditionExpression: "x".repeat(2001) }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/parallel-run-summary (Wave 13)", () => {
  const fullInput = () => ({
    scenarios: [
      { id: "s1", status: "active" as const, progress: 80 },
      { id: "s2", status: "completed" as const, progress: 100 },
    ],
    comparisons: [
      { id: "c1", status: "match" as const, variancePercent: 0 },
      { id: "c2", status: "within_threshold" as const, variancePercent: 0.05 },
      { id: "c3", status: "exceeds_threshold" as const, variancePercent: 1.2 },
    ],
    discrepancies: [
      { id: "d1", severity: "critical" as const, status: "open" as const },
      { id: "d2", severity: "low" as const, status: "resolved" as const },
    ],
    readiness: [
      { id: "r1", category: "data", isComplete: true },
      { id: "r2", category: "ops", isComplete: false },
    ],
    stakeholders: [
      { id: "u1", hasSigned: true, decision: "approve" as const },
      { id: "u2", hasSigned: false },
    ],
  });

  it("computes scenario/comparison/discrepancy stats and recommends no-go on critical open", async () => {
    const res = await request(app).post("/api/analytics/parallel-run-summary").send(fullInput());
    expect(res.status).toBe(200);
    expect(res.body.scenarioStats.avgProgress).toBe(90);
    expect(res.body.comparisonStats.matchRate).toBeCloseTo(66.7, 1);
    expect(res.body.discrepancyStats.criticalOpen).toBe(1);
    expect(res.body.goLiveRecommendation).toBe("no-go");
    expect(res.body.blockers.length).toBeGreaterThan(0);
  });

  it("returns 'go' when everything green", async () => {
    const res = await request(app).post("/api/analytics/parallel-run-summary").send({
      scenarios: [{ id: "s1", status: "completed", progress: 100 }],
      comparisons: [{ id: "c1", status: "match", variancePercent: 0 }],
      discrepancies: [],
      readiness: [{ id: "r1", category: "go", isComplete: true }],
      stakeholders: [{ id: "u1", hasSigned: true, decision: "approve" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.goLiveRecommendation).toBe("go");
    expect(res.body.readinessStats.readinessScore).toBe(100);
    expect(res.body.blockers).toEqual([]);
  });

  it("returns 'conditional' when readiness <90% but no blockers", async () => {
    const readiness = Array.from({ length: 10 }, (_, i) => ({
      id: `r${i}`,
      category: "x",
      isComplete: i < 8,
    }));
    const res = await request(app).post("/api/analytics/parallel-run-summary").send({
      scenarios: [], comparisons: [], discrepancies: [], readiness, stakeholders: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.readinessStats.readinessScore).toBe(80);
    expect(res.body.goLiveRecommendation).toBe("conditional");
  });

  it("flags low match rate as blocker", async () => {
    const res = await request(app).post("/api/analytics/parallel-run-summary").send({
      scenarios: [],
      comparisons: [
        { id: "c1", status: "exceeds_threshold", variancePercent: 5 },
        { id: "c2", status: "exceeds_threshold", variancePercent: 6 },
      ],
      discrepancies: [],
      readiness: [],
      stakeholders: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.blockers.some((b: string) => b.toLowerCase().includes("match rate"))).toBe(true);
  });

  it("rejects invalid severity", async () => {
    const res = await request(app).post("/api/analytics/parallel-run-summary").send({
      scenarios: [], comparisons: [], readiness: [], stakeholders: [],
      discrepancies: [{ id: "d1", severity: "showstopper", status: "open" }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/training-progress (Wave 13)", () => {
  const baseInput = () => ({
    users: [
      { id: "1", department: "Finance", status: "completed" as const, progressPercent: 100 },
      { id: "2", department: "Finance", status: "in-progress" as const, progressPercent: 50 },
      { id: "3", department: "Sales", status: "overdue" as const, progressPercent: 20 },
      { id: "4", department: "Sales", status: "not-started" as const, progressPercent: 0 },
    ],
    departments: [
      { department: "Finance", totalUsers: 2, completed: 1, overdue: 0, completionRate: 50 },
      { department: "Sales", totalUsers: 2, completed: 0, overdue: 1, completionRate: 25 },
      { department: "IT", totalUsers: 5, completed: 4, overdue: 0, completionRate: 80 },
    ],
    certifications: [
      { id: "c1", name: "PL-300", usersAchieved: 5, totalEligible: 100 },
      { id: "c2", name: "DP-500", usersAchieved: 50, totalEligible: 80 },
    ],
  });

  it("computes overall completion and at-risk count", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.totalUsers).toBe(4);
    expect(res.body.completedUsers).toBe(1);
    expect(res.body.overallCompletion).toBe(25);
    expect(res.body.overdueUsers).toBe(1);
    expect(res.body.atRiskCount).toBeGreaterThanOrEqual(1);
  });

  it("ranks departments and identifies laggers", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.topDepartments[0].department).toBe("IT");
    expect(res.body.laggingDepartments[0].department).toBe("Sales");
  });

  it("ranks certification gaps ascending by achievement rate", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.certificationGaps[0].name).toBe("PL-300");
    expect(res.body.certificationGaps[0].achievementRate).toBeCloseTo(5, 1);
    expect(res.body.certificationGaps[0].gap).toBe(95);
  });

  it("flags overdue + low-cert recommendations", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("overdue"))).toBe(true);
    expect(res.body.recommendations.some((r: string) => r.includes("PL-300"))).toBe(true);
  });

  it("congratulates on-track adoption when ≥80% complete", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send({
      users: [
        { id: "1", department: "X", status: "completed", progressPercent: 100 },
        { id: "2", department: "X", status: "completed", progressPercent: 100 },
        { id: "3", department: "X", status: "completed", progressPercent: 100 },
        { id: "4", department: "X", status: "completed", progressPercent: 100 },
        { id: "5", department: "X", status: "in-progress", progressPercent: 80 },
      ],
      departments: [{ department: "X", totalUsers: 5, completed: 4, overdue: 0, completionRate: 80 }],
      certifications: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("on track"))).toBe(true);
  });

  it("rejects bad status enum", async () => {
    const res = await request(app).post("/api/analytics/training-progress").send({
      users: [{ id: "1", department: "X", status: "stalled", progressPercent: 0 }],
      departments: [], certifications: [],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/dataflow-dataset-decision (Wave 14)", () => {
  it("recommends dataflow-dataset for enterprise-large-centralized", async () => {
    const res = await request(app).post("/api/analytics/dataflow-dataset-decision").send({
      answers: {
        "data-volume": "large",
        "refresh-frequency": "daily",
        "data-reuse": "many",
        "transformation-complexity": "complex",
        "team-structure": "centralized",
        "governance": "high",
        "performance": "batch",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendation).toBe("dataflow-dataset");
    expect(res.body.confidence).toBeGreaterThan(80);
    expect(res.body.isComplete).toBe(true);
  });

  it("recommends directquery for real-time hourly small-team scenario", async () => {
    const res = await request(app).post("/api/analytics/dataflow-dataset-decision").send({
      answers: {
        "data-volume": "large",
        "refresh-frequency": "hourly",
        "data-reuse": "few",
        "transformation-complexity": "simple",
        "team-structure": "decentralized",
        "governance": "low",
        "performance": "realtime",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendation).toBe("directquery");
  });

  it("flags incomplete answers without crashing", async () => {
    const res = await request(app).post("/api/analytics/dataflow-dataset-decision").send({
      answers: { "data-volume": "small" },
    });
    expect(res.status).toBe(200);
    expect(res.body.isComplete).toBe(false);
    expect(res.body.answeredCount).toBe(1);
    expect(res.body.totalQuestions).toBe(7);
  });

  it("returns alternatives within 70% of winner score", async () => {
    const res = await request(app).post("/api/analytics/dataflow-dataset-decision").send({
      answers: {
        "data-volume": "medium",
        "refresh-frequency": "daily",
        "data-reuse": "few",
        "transformation-complexity": "moderate",
        "team-structure": "hybrid",
        "governance": "medium",
        "performance": "batch",
      },
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.alternatives)).toBe(true);
  });

  it("rejects oversized answer payload", async () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 51; i++) big[`q${i}`] = "x";
    const res = await request(app).post("/api/analytics/dataflow-dataset-decision").send({ answers: big });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/endorsement-strategy (Wave 14)", () => {
  const baseInput = () => ({
    mappings: [
      { id: "1", qlikApp: "Sales", endorsementLevel: "certified" as const, targetWorkspace: "Enterprise" },
      { id: "2", qlikApp: "Marketing", endorsementLevel: "promoted" as const, targetWorkspace: "Marketing" },
      { id: "3", qlikApp: "Adhoc", endorsementLevel: "none" as const, targetWorkspace: "Self-Service" },
    ],
    criteria: [
      { id: "c1", name: "Data accuracy", required: true },
      { id: "c2", name: "Security", required: true },
      { id: "c3", name: "Documentation", required: false },
    ],
    governanceMatrix: [
      { contentType: "Exec", certified: true, promoted: false, requiresReview: true, reviewFrequency: "Quarterly" },
      { contentType: "Ops", certified: false, promoted: true, requiresReview: true, reviewFrequency: "Quarterly" },
    ],
    workflowSteps: [
      { id: "w1", role: "Data Steward", action: "Validate data" },
      { id: "w2", role: "BI Admin", action: "Apply badge" },
      { id: "w3", role: "Business Owner", action: "Sign off" },
    ],
  });

  it("computes totals + certification rate", async () => {
    const res = await request(app).post("/api/analytics/endorsement-strategy").send(baseInput());
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ mappings: 3, certified: 1, promoted: 1, none: 1 });
    expect(res.body.certificationRate).toBeCloseTo(33.3, 1);
    expect(res.body.requiredCriteria).toBe(2);
  });

  it("flags workflow gaps when steward/admin/owner roles are missing", async () => {
    const res = await request(app).post("/api/analytics/endorsement-strategy").send({
      ...baseInput(),
      workflowSteps: [{ id: "w1", role: "Engineer", action: "Build" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.workflowGaps.length).toBeGreaterThanOrEqual(3);
    expect(res.body.workflowGaps.some((g: string) => g.toLowerCase().includes("steward"))).toBe(true);
  });

  it("warns when certification rate exceeds 50%", async () => {
    const res = await request(app).post("/api/analytics/endorsement-strategy").send({
      ...baseInput(),
      mappings: [
        { id: "1", qlikApp: "A", endorsementLevel: "certified", targetWorkspace: "x" },
        { id: "2", qlikApp: "B", endorsementLevel: "certified", targetWorkspace: "x" },
        { id: "3", qlikApp: "C", endorsementLevel: "none", targetWorkspace: "x" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("dilutes"))).toBe(true);
  });

  it("returns recommendations on empty input", async () => {
    const res = await request(app).post("/api/analytics/endorsement-strategy").send({
      mappings: [], criteria: [], governanceMatrix: [], workflowSteps: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.length).toBeGreaterThan(0);
  });

  it("rejects invalid endorsementLevel", async () => {
    const res = await request(app).post("/api/analytics/endorsement-strategy").send({
      mappings: [{ id: "1", qlikApp: "A", endorsementLevel: "blessed", targetWorkspace: "x" }],
      criteria: [], governanceMatrix: [], workflowSteps: [],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/goals-metrics-migrate (Wave 14)", () => {
  it("translates simple Sum() KPI to DAX SUM with low complexity", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [{
        id: "k1", name: "Revenue", expression: "Sum(Revenue)", targetExpression: "100000",
        statusCondition: "Green if hit, Red if miss", trendType: "Arrow",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.goals[0].currentValueDax).toContain("SUM(");
    expect(res.body.goals[0].complexity).toBe("low");
    expect(res.body.goals[0].trendIndicator).toBe("up-down");
    expect(res.body.summary.byComplexity.low).toBe(1);
  });

  it("flags Set Analysis as high complexity needing manual review", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [{
        id: "k1", name: "YTD Sales", expression: "Sum({<Year={$(vCurrent)}>}Sales)",
        targetExpression: "Sum(Target)", statusCondition: "if(x>0,Green,Red)", trendType: "Currency",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.goals[0].complexity).toBe("high");
    expect(res.body.goals[0].warnings.length).toBeGreaterThan(0);
    expect(res.body.summary.needsManualReview).toBe(1);
  });

  it("parses status condition with green/yellow/red into 3 status rules", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [{
        id: "k1", name: "CSAT", expression: "Avg(Score)", targetExpression: "4.5",
        statusCondition: "Green if >=4.5, Yellow if >=3.5, Red otherwise", trendType: "Gauge",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.goals[0].statusRules).toHaveLength(3);
    expect(res.body.goals[0].statusRules.map((r: any) => r.status)).toEqual(
      expect.arrayContaining(["on-track", "at-risk", "behind"]),
    );
    expect(res.body.goals[0].trendIndicator).toBe("gauge");
  });

  it("returns recommendation when all KPIs translate cleanly", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [
        { id: "k1", name: "A", expression: "Sum(X)", targetExpression: "Sum(Y)", statusCondition: "Green if hit", trendType: "Arrow" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.some((r: string) => r.toLowerCase().includes("translated cleanly"))).toBe(true);
  });

  it("uses up-down trend by default for arrow", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [{ id: "k1", name: "A", expression: "Count(X)", targetExpression: "100", statusCondition: "", trendType: "" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.goals[0].trendIndicator).toBe("default");
    expect(res.body.goals[0].statusRules.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects oversized expression", async () => {
    const res = await request(app).post("/api/analytics/goals-metrics-migrate").send({
      kpis: [{ id: "k1", name: "A", expression: "x".repeat(2001), targetExpression: "y", statusCondition: "", trendType: "" }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/associative-model (Wave 15)", () => {
  const orderModel = () => ({
    tables: [
      {
        id: "orders", name: "Orders", recordCount: 1500000,
        fields: [
          { name: "OrderID", isPrimaryKey: true },
          { name: "OrderDate" },
          { name: "CustomerID", isForeignKey: true, referencesTable: "Customers" },
          { name: "ProductID", isForeignKey: true, referencesTable: "Products" },
          { name: "EmployeeID", isForeignKey: true, referencesTable: "Employees" },
          { name: "Quantity" }, { name: "UnitPrice" },
        ],
      },
      {
        id: "customers", name: "Customers", recordCount: 25000,
        fields: [
          { name: "CustomerID", isPrimaryKey: true },
          { name: "CustomerName" }, { name: "City" }, { name: "Country" },
        ],
      },
      {
        id: "products", name: "Products", recordCount: 500,
        fields: [{ name: "ProductID", isPrimaryKey: true }, { name: "ProductName" }],
      },
      {
        id: "employees", name: "Employees", recordCount: 50,
        fields: [{ name: "EmployeeID", isPrimaryKey: true }, { name: "City" }, { name: "Country" }],
      },
    ],
  });

  it("classifies Orders as fact, dimensions correctly", async () => {
    const res = await request(app).post("/api/analytics/associative-model").send(orderModel());
    expect(res.status).toBe(200);
    const orders = res.body.tableClassifications.find((c: any) => c.name === "Orders");
    expect(orders.type).toBe("fact");
    expect(res.body.stats.facts).toBe(1);
    expect(res.body.stats.dimensions).toBeGreaterThanOrEqual(2);
  });

  it("detects synthetic key on City+Country across multiple tables", async () => {
    const res = await request(app).post("/api/analytics/associative-model").send(orderModel());
    expect(res.status).toBe(200);
    const synthetic = res.body.warnings.filter((w: any) => w.type === "synthetic");
    expect(synthetic.length).toBeGreaterThan(0);
    expect(res.body.stats.syntheticKeyGroups).toBeGreaterThan(0);
  });

  it("flags missing date dimension when no Calendar table", async () => {
    const res = await request(app).post("/api/analytics/associative-model").send(orderModel());
    expect(res.status).toBe(200);
    const dateWarn = res.body.warnings.find((w: any) => w.type === "missing-date");
    expect(dateWarn).toBeDefined();
  });

  it("returns healthy recommendation on minimal clean model", async () => {
    const res = await request(app).post("/api/analytics/associative-model").send({
      tables: [
        { id: "f", name: "Sales", recordCount: 200000, fields: [
          { name: "SalesID", isPrimaryKey: true }, { name: "OrderDate" },
          { name: "CustID", isForeignKey: true, referencesTable: "Cust" },
          { name: "ProdID", isForeignKey: true, referencesTable: "Prod" },
          { name: "GeoID", isForeignKey: true, referencesTable: "Geo" },
          { name: "Qty" }, { name: "Amount" },
        ] },
        { id: "c", name: "Cust", recordCount: 1000, fields: [{ name: "CustID", isPrimaryKey: true }, { name: "CustName" }] },
        { id: "p", name: "Prod", recordCount: 100, fields: [{ name: "ProdID", isPrimaryKey: true }, { name: "ProdName" }] },
        { id: "g", name: "Geo", recordCount: 50, fields: [{ name: "GeoID", isPrimaryKey: true }, { name: "GeoName" }] },
        { id: "d", name: "Date", recordCount: 365, fields: [{ name: "DateID", isPrimaryKey: true }, { name: "Day" }] },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.stats.facts).toBe(1);
  });

  it("rejects oversized payload", async () => {
    const tables = Array.from({ length: 501 }, (_, i) => ({ id: `t${i}`, name: `T${i}`, fields: [] }));
    const res = await request(app).post("/api/analytics/associative-model").send({ tables });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/bookmark-story-migrate (Wave 15)", () => {
  it("converts shared bookmark to report-bookmark with mapped filters", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [{
        id: "bm1", name: "Q4", selectionState: "Quarter='Q4', Year=2024",
        layoutState: "default", associatedApp: "Sales", type: "shared",
      }],
      stories: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.bookmarks[0].powerBiType).toBe("report-bookmark");
    expect(res.body.bookmarks[0].complexity).toBe("low");
    expect(res.body.bookmarks[0].mappedFilters).toEqual(expect.arrayContaining(["Quarter", "Year"]));
    expect(res.body.summary.shared).toBe(1);
  });

  it("flags Set Analysis bookmark as high complexity", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [{
        id: "bm1", name: "YTD", selectionState: "Sum({<Year={$(vYear)}>}Sales)",
        layoutState: "", associatedApp: "X", type: "shared",
      }],
      stories: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.bookmarks[0].complexity).toBe("high");
    expect(res.body.bookmarks[0].warnings.length).toBeGreaterThan(0);
    expect(res.body.summary.needsManualReview).toBe(1);
  });

  it("routes story with >4 slides to powerpoint-export", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [],
      stories: [{
        id: "s1", name: "Big", slides: 6, narrativeText: "x",
        mediaContent: ["Chart A", "Map B"], associatedApp: "X",
      }],
    });
    expect(res.status).toBe(200);
    expect(res.body.stories[0].targetMethod).toBe("powerpoint-export");
    expect(res.body.summary.totalSlides).toBeGreaterThanOrEqual(6);
  });

  it("uses bookmark-tour for short story", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [],
      stories: [{ id: "s1", name: "Short", slides: 3, narrativeText: "x", mediaContent: [], associatedApp: "X" }],
    });
    expect(res.status).toBe(200);
    expect(res.body.stories[0].targetMethod).toBe("bookmark-tour");
  });

  it("returns helpful recommendation when both empty", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [], stories: [],
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendations.length).toBeGreaterThan(0);
  });

  it("rejects invalid bookmark type", async () => {
    const res = await request(app).post("/api/analytics/bookmark-story-migrate").send({
      bookmarks: [{ id: "bm", name: "x", selectionState: "", layoutState: "", associatedApp: "", type: "private" }],
      stories: [],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/dbt-lineage (Wave 15)", () => {
  const goodLineage = () => ({
    nodes: [
      { id: "src_a", name: "src_a", type: "source", schema: "raw", materialized: "view", columns: 10, tests: 2, testsPassing: 2, upstream: [], downstream: ["stg_a"], tags: ["pii"] },
      { id: "stg_a", name: "stg_a", type: "staging", schema: "stg", materialized: "view", columns: 8, tests: 4, testsPassing: 4, upstream: ["src_a"], downstream: ["mart_a"], tags: ["pii"] },
      { id: "mart_a", name: "mart_a", type: "mart", schema: "marts", materialized: "incremental", columns: 12, tests: 5, testsPassing: 5, upstream: ["stg_a"], downstream: ["exp_a"], tags: ["bi"] },
      { id: "exp_a", name: "Dashboard", type: "exposure", schema: "pbi", materialized: "view", columns: 0, tests: 0, testsPassing: 0, upstream: ["mart_a"], downstream: [], tags: ["pbi"] },
    ],
  });

  it("computes layer counts and 100% pass rate", async () => {
    const res = await request(app).post("/api/analytics/dbt-lineage").send(goodLineage());
    expect(res.status).toBe(200);
    expect(res.body.layerCounts).toEqual({ source: 1, staging: 1, intermediate: 0, mart: 1, exposure: 1 });
    expect(res.body.testCoverage.passRate).toBe(100);
    expect(res.body.recommendations[0]).toMatch(/healthy/i);
  });

  it("flags failing tests and lowers pass rate", async () => {
    const data = goodLineage();
    data.nodes[1].testsPassing = 2;
    const res = await request(app).post("/api/analytics/dbt-lineage").send(data);
    expect(res.status).toBe(200);
    expect(res.body.testCoverage.passing).toBe(9);
    expect(res.body.testCoverage.failing).toBe(2);
    expect(res.body.testCoverage.nodesWithFailingTests).toContain("stg_a");
    expect(res.body.recommendations.some((r: string) => r.includes("Test pass rate"))).toBe(true);
  });

  it("detects broken edge when upstream points to missing node", async () => {
    const data = goodLineage();
    data.nodes[1].upstream = ["src_missing"];
    const res = await request(app).post("/api/analytics/dbt-lineage").send(data);
    expect(res.status).toBe(200);
    expect(res.body.brokenEdges.length).toBeGreaterThan(0);
    expect(res.body.brokenEdges.some((e: any) => e.reason === "unknown-target")).toBe(true);
  });

  it("flags mart without exposure", async () => {
    const data = goodLineage();
    data.nodes[2].downstream = [];
    data.nodes = data.nodes.filter((n) => n.type !== "exposure");
    const res = await request(app).post("/api/analytics/dbt-lineage").send(data);
    expect(res.status).toBe(200);
    expect(res.body.exposureGaps).toContain("mart_a");
  });

  it("flags PII inheritance gap", async () => {
    const data = goodLineage();
    data.nodes[1].tags = [];
    const res = await request(app).post("/api/analytics/dbt-lineage").send(data);
    expect(res.status).toBe(200);
    expect(res.body.piiNodesMissingTag).toContain("stg_a");
  });

  it("rejects invalid node type", async () => {
    const res = await request(app).post("/api/analytics/dbt-lineage").send({
      nodes: [{ id: "x", name: "x", type: "metric", schema: "s", materialized: "view", columns: 0, tests: 0, testsPassing: 0, upstream: [], downstream: [], tags: [] }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/change-management (Wave 16)", () => {
  const baseReq = (overrides: Partial<any> = {}) => ({
    id: "CR-1", title: "T", type: "technical", priority: "medium",
    status: "review", impact: "medium", department: "IT",
    createdAt: "2026-01-01", updatedAt: "2026-01-01", ...overrides,
  });

  it("aggregates by status/priority/type and counts departments", async () => {
    const res = await request(app).post("/api/analytics/change-management").send({
      requests: [
        baseReq({ id: "1", priority: "critical", department: "IT" }),
        baseReq({ id: "2", status: "approved", priority: "high", department: "Finance" }),
        baseReq({ id: "3", type: "process", department: "IT" }),
      ],
      asOf: "2026-01-05",
    });
    expect(res.status).toBe(200);
    expect(res.body.byPriority.critical).toBe(1);
    expect(res.body.byStatus.review).toBe(2);
    expect(res.body.byDepartment.find((d: any) => d.department === "IT").count).toBe(2);
    expect(res.body.byDepartment.find((d: any) => d.department === "IT").criticalCount).toBe(1);
  });

  it("flags requests stuck >7 days", async () => {
    const res = await request(app).post("/api/analytics/change-management").send({
      requests: [
        baseReq({ id: "stale", status: "submitted", updatedAt: "2026-01-01" }),
        baseReq({ id: "fresh", status: "review", updatedAt: "2026-01-25" }),
      ],
      asOf: "2026-01-30",
    });
    expect(res.status).toBe(200);
    expect(res.body.stuckRequests.map((s: any) => s.id)).toEqual(["stale"]);
    expect(res.body.stuckRequests[0].daysInStatus).toBeGreaterThan(7);
  });

  it("identifies blocked approval after prior approvers signed off", async () => {
    const res = await request(app).post("/api/analytics/change-management").send({
      requests: [baseReq({ id: "CR-1" })],
      approvalSteps: [
        { id: "a1", requestId: "CR-1", approver: "Alice", role: "Tech Lead", status: "approved", timestamp: "" },
        { id: "a2", requestId: "CR-1", approver: "Bob", role: "Infra Mgr", status: "pending", timestamp: "" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.blockedApprovals.length).toBe(1);
    expect(res.body.blockedApprovals[0].pendingApprover).toBe("Bob");
  });

  it("sums affected users and lists high-risk departments", async () => {
    const res = await request(app).post("/api/analytics/change-management").send({
      requests: [baseReq()],
      departmentImpacts: [
        { id: "d1", name: "Clinical", userCount: 180, impactLevel: "high", riskLevel: "high", trainingNeeds: [] },
        { id: "d2", name: "HR", userCount: 28, impactLevel: "medium", riskLevel: "low", trainingNeeds: [] },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.totalAffectedUsers).toBe(208);
    expect(res.body.highRiskDepartments).toEqual(["Clinical"]);
  });

  it("rejects invalid status enum", async () => {
    const res = await request(app).post("/api/analytics/change-management").send({
      requests: [baseReq({ status: "invalid" })],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/paginated-reports (Wave 16)", () => {
  const r = (overrides: Partial<any> = {}) => ({
    id: "1", name: "R", dataSourceType: "SQL Server",
    status: "Active", migrationStatus: "Not Started", ...overrides,
  });

  it("computes migration progress and gateway requirements", async () => {
    const res = await request(app).post("/api/analytics/paginated-reports").send({
      reports: [
        r({ id: "1", migrationStatus: "Completed", dataSourceType: "Power BI Dataset" }),
        r({ id: "2", migrationStatus: "In Progress", dataSourceType: "Oracle" }),
        r({ id: "3", migrationStatus: "Not Started", dataSourceType: "SQL Server" }),
        r({ id: "4", migrationStatus: "N/A", dataSourceType: "Azure SQL" }),
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.migrationProgressPercent).toBeCloseTo(33.3, 1);
    expect(res.body.gatewayRequired).toBe(2);
    expect(res.body.cloudNative).toBe(2);
  });

  it("flags Failed and Pending Migration as blockers", async () => {
    const res = await request(app).post("/api/analytics/paginated-reports").send({
      reports: [
        r({ id: "f", status: "Failed" }),
        r({ id: "p", status: "Pending Migration", migrationStatus: "Not Started" }),
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.blockers.length).toBe(2);
    expect(res.body.blockers.map((b: any) => b.id).sort()).toEqual(["f", "p"]);
  });

  it("computes checklist completion percent", async () => {
    const res = await request(app).post("/api/analytics/paginated-reports").send({
      reports: [r()],
      checkedItems: { a: true, b: true, c: false },
      totalChecklistItems: 8,
    });
    expect(res.status).toBe(200);
    expect(res.body.checklistCompletion.completed).toBe(2);
    expect(res.body.checklistCompletion.percent).toBe(25);
  });

  it("returns empty-state recommendation when nothing eligible", async () => {
    const res = await request(app).post("/api/analytics/paginated-reports").send({
      reports: [r({ migrationStatus: "Completed", dataSourceType: "Power BI Dataset" })],
      checkedItems: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`k${i}`, true])),
      totalChecklistItems: 8,
    });
    expect(res.status).toBe(200);
    expect(res.body.migrationProgressPercent).toBe(100);
    expect(res.body.recommendations[0]).toMatch(/on track/i);
  });

  it("rejects invalid dataSourceType", async () => {
    const res = await request(app).post("/api/analytics/paginated-reports").send({
      reports: [r({ dataSourceType: "MongoDB" })],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/rollback-governance (Wave 16)", () => {
  const goodPlan = () => ({
    steps: [
      { id: "s1", order: 1, phase: "Initiation", responsible: "X", estimatedTime: "5 min", dependencies: [], completed: false },
      { id: "s2", order: 2, phase: "Execution", responsible: "Y", estimatedTime: "30 min", dependencies: ["s1"], completed: false },
      { id: "s3", order: 3, phase: "Closure", responsible: "Z", estimatedTime: "2 hours", dependencies: ["s2"], completed: false },
    ],
    drills: [{ id: "d1", scheduledDate: "2026-01-01", status: "completed" }],
    testLogs: [
      { id: "t1", result: "passed" }, { id: "t2", result: "passed" }, { id: "t3", result: "passed" },
      { id: "t4", result: "passed" }, { id: "t5", result: "passed" }, { id: "t6", result: "passed" },
      { id: "t7", result: "passed" }, { id: "t8", result: "passed" }, { id: "t9", result: "passed" },
      { id: "t10", result: "partial" },
    ],
    issues: [],
    asOf: "2026-01-15",
  });

  it("computes total minutes and critical path", async () => {
    const res = await request(app).post("/api/analytics/rollback-governance").send(goodPlan());
    expect(res.status).toBe(200);
    expect(res.body.totalEstimatedMinutes).toBe(155);
    expect(res.body.criticalPath.steps).toEqual(["s1", "s2", "s3"]);
    expect(res.body.criticalPath.minutes).toBe(155);
  });

  it("aggregates phases", async () => {
    const res = await request(app).post("/api/analytics/rollback-governance").send(goodPlan());
    expect(res.status).toBe(200);
    expect(res.body.byPhase.Initiation.stepCount).toBe(1);
    expect(res.body.byPhase.Closure.minutes).toBe(120);
  });

  it("detects unmet dependencies", async () => {
    const data = goodPlan();
    data.steps[1].dependencies = ["missing"];
    const res = await request(app).post("/api/analytics/rollback-governance").send(data);
    expect(res.status).toBe(200);
    expect(res.body.unmetDependencies.length).toBe(1);
    expect(res.body.unmetDependencies[0].missing).toBe("missing");
  });

  it("scores ready when drill recent + all passing tests + no issues", async () => {
    const res = await request(app).post("/api/analytics/rollback-governance").send(goodPlan());
    expect(res.status).toBe(200);
    expect(res.body.readinessScore).toBeGreaterThanOrEqual(85);
    expect(res.body.readinessLevel).toBe("ready");
  });

  it("flags open critical issues and lowers readiness", async () => {
    const data = goodPlan();
    data.issues = [{ id: "i1", severity: "critical", status: "open" }];
    const res = await request(app).post("/api/analytics/rollback-governance").send(data);
    expect(res.status).toBe(200);
    expect(res.body.openCriticalIssues).toBe(1);
    expect(res.body.readinessLevel).not.toBe("ready");
    expect(res.body.recommendations.some((r: string) => r.includes("critical"))).toBe(true);
  });

  it("rejects invalid step phase missing", async () => {
    const res = await request(app).post("/api/analytics/rollback-governance").send({
      steps: [{ id: "s1", order: 1, phase: "", responsible: "x", estimatedTime: "5 min", dependencies: [], completed: false }],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/pbi-deployment (Wave 17)", () => {
  const baseWs = [
    { id: "w1", name: "Prod", capacityType: "premium" as const, dashboardCount: 8, memberCount: 30 },
    { id: "w2", name: "Shared-WS", capacityType: "shared" as const, dashboardCount: 7, memberCount: 12 },
  ];
  it("computes counts, success rate, and gateway failure category", async () => {
    const res = await request(app).post("/api/analytics/pbi-deployment").send({
      workspaces: baseWs,
      jobs: [
        { id: "j1", reportName: "A.pbix", targetWorkspace: "Prod", status: "deployed", progress: 100 },
        { id: "j2", reportName: "B.pbix", targetWorkspace: "Prod", status: "deployed", progress: 100 },
        { id: "j3", reportName: "C.pbix", targetWorkspace: "Shared-WS", status: "failed", progress: 40, errorMessage: "Gateway connection timeout" },
        { id: "j4", reportName: "D.pbix", targetWorkspace: "Prod", status: "pending", progress: 0 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.deployedCount).toBe(2);
    expect(res.body.failedCount).toBe(1);
    expect(res.body.pendingCount).toBe(1);
    expect(res.body.successRate).toBe(50);
    expect(res.body.failureCategories[0]).toEqual({ category: "gateway", count: 1 });
    expect(res.body.recommendations.some((r: string) => r.includes("gateway"))).toBe(true);
  });
  it("flags shared-capacity workspaces with 5+ dashboards", async () => {
    const res = await request(app).post("/api/analytics/pbi-deployment").send({ workspaces: baseWs, jobs: [] });
    expect(res.body.sharedCapacityWarnings).toHaveLength(1);
    expect(res.body.sharedCapacityWarnings[0]).toContain("Shared-WS");
  });
  it("returns healthy message when no failures or warnings", async () => {
    const res = await request(app).post("/api/analytics/pbi-deployment").send({
      workspaces: [{ id: "w1", name: "Prod", capacityType: "premium" as const, dashboardCount: 3, memberCount: 5 }],
      jobs: [{ id: "j1", reportName: "X", targetWorkspace: "Prod", status: "deployed", progress: 100 }],
    });
    expect(res.body.recommendations).toContain("Deployment pipeline is healthy");
  });
  it("rejects malformed payload with 400", async () => {
    const res = await request(app).post("/api/analytics/pbi-deployment").send({ workspaces: "nope" });
    expect(res.status).toBe(400);
  });
  it("counts capacity-warning workspaces under load", async () => {
    const res = await request(app).post("/api/analytics/pbi-deployment").send({
      workspaces: [{ id: "w1", name: "Shared-WS", capacityType: "shared" as const, dashboardCount: 2, memberCount: 5 }],
      jobs: [
        { id: "j1", reportName: "A", targetWorkspace: "Shared-WS", status: "deploying", progress: 50 },
        { id: "j2", reportName: "B", targetWorkspace: "Shared-WS", status: "pending", progress: 0 },
      ],
    });
    const ws = res.body.workspaceLoad.find((w: any) => w.workspaceName === "Shared-WS");
    expect(ws.activeJobs).toBe(2);
    expect(ws.capacityWarning).toBe(true);
  });
});

describe("POST /api/analytics/pbi-embedded (Wave 17)", () => {
  const skus = [
    { sku: "A1", type: "A-SKU" as const, vCores: 1, costPerHour: 1.0, costPerMonth: 730, maxConcurrentUsers: 5, autoPause: true },
    { sku: "A2", type: "A-SKU" as const, vCores: 2, costPerHour: 2.0, costPerMonth: 1460, maxConcurrentUsers: 10, autoPause: true },
    { sku: "A4", type: "A-SKU" as const, vCores: 8, costPerHour: 8.0, costPerMonth: 5840, maxConcurrentUsers: 50, autoPause: true },
    { sku: "EM2", type: "EM-SKU" as const, vCores: 2, costPerHour: 0, costPerMonth: 1350, maxConcurrentUsers: 10, autoPause: false },
  ];
  it("recommends smallest SKU meeting concurrent users", async () => {
    const res = await request(app).post("/api/analytics/pbi-embedded").send({
      concurrentUsers: 8, reportsRendered: 1000, avgRenderTimeSec: 2, peakHoursPerDay: 8,
      autoPauseEnabled: true, autoPauseHours: 12, isExternalUsers: true, multiTenant: false, skus,
    });
    expect(res.status).toBe(200);
    expect(res.body.recommendedSku).toBe("A2");
    expect(res.body.embeddingMode).toBe("App Owns Data");
    expect(res.body.rlsPattern).toBe("Dynamic RLS");
  });
  it("uses Custom Data Identity for multi-tenant", async () => {
    const res = await request(app).post("/api/analytics/pbi-embedded").send({
      concurrentUsers: 5, reportsRendered: 100, avgRenderTimeSec: 1, peakHoursPerDay: 4,
      autoPauseEnabled: false, autoPauseHours: 0, isExternalUsers: true, multiTenant: true, skus,
    });
    expect(res.body.rlsPattern).toBe("Custom Data Identity");
    expect(res.body.recommendations.some((r: string) => r.includes("CUSTOMDATA"))).toBe(true);
  });
  it("warns on slow render times", async () => {
    const res = await request(app).post("/api/analytics/pbi-embedded").send({
      concurrentUsers: 3, reportsRendered: 100, avgRenderTimeSec: 8, peakHoursPerDay: 8,
      autoPauseEnabled: false, autoPauseHours: 0, isExternalUsers: false, multiTenant: false, skus,
    });
    expect(res.body.warnings.some((w: string) => w.includes("render"))).toBe(true);
    expect(res.body.embeddingMode).toBe("User Owns Data");
  });
  it("computes auto-pause savings", async () => {
    const res = await request(app).post("/api/analytics/pbi-embedded").send({
      concurrentUsers: 3, reportsRendered: 100, avgRenderTimeSec: 1, peakHoursPerDay: 8,
      autoPauseEnabled: true, autoPauseHours: 12, isExternalUsers: false, multiTenant: false, skus,
    });
    expect(res.body.savingsFromAutoPause).toBeGreaterThan(0);
  });
  it("rejects empty skus list", async () => {
    const res = await request(app).post("/api/analytics/pbi-embedded").send({
      concurrentUsers: 1, reportsRendered: 0, avgRenderTimeSec: 0, peakHoursPerDay: 0,
      autoPauseEnabled: false, autoPauseHours: 0, isExternalUsers: false, multiTenant: false, skus: [],
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/qlik-api-import (Wave 17)", () => {
  const baseApps = [
    { id: "a1", name: "Sales", spaceName: "Prod", size: "245 MB", sheets: 12, measures: 87, dimensions: 34, expressions: 156, lastReloadTime: "2026-04-25T00:00:00Z" },
    { id: "a2", name: "Finance", spaceName: "Prod", size: "512 MB", sheets: 24, measures: 142, dimensions: 56, expressions: 298, lastReloadTime: "2026-04-20T00:00:00Z" },
    { id: "a3", name: "OldApp", spaceName: "Dev", size: "50 MB", sheets: 4, measures: 10, dimensions: 5, expressions: 15, lastReloadTime: "2024-01-01T00:00:00Z" },
  ];
  const asOf = "2026-05-07T00:00:00Z";
  it("aggregates totals and complexity buckets", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: baseApps, asOf });
    expect(res.status).toBe(200);
    expect(res.body.totalApps).toBe(3);
    expect(res.body.totalExpressions).toBe(156 + 298 + 15);
    expect(res.body.byComplexity.high).toBe(2);
    expect(res.body.byComplexity.low).toBe(1);
    expect(res.body.totalSizeMB).toBe(245 + 512 + 50);
  });
  it("flags stale apps not reloaded in 30+ days", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: baseApps, asOf });
    expect(res.body.staleApps).toHaveLength(1);
    expect(res.body.staleApps[0].name).toBe("OldApp");
    expect(res.body.staleApps[0].daysSinceReload).toBeGreaterThan(30);
  });
  it("flags large apps (>=500MB)", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: baseApps, asOf });
    expect(res.body.largeApps).toHaveLength(1);
    expect(res.body.largeApps[0].name).toBe("Finance");
  });
  it("groups by space sorted by expression count", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: baseApps, asOf });
    expect(res.body.bySpace[0].spaceName).toBe("Prod");
    expect(res.body.bySpace[0].totalExpressions).toBe(156 + 298);
  });
  it("returns ready message for empty portfolio", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: [], asOf });
    expect(res.body.totalApps).toBe(0);
    expect(res.body.recommendations).toContain("Portfolio is migration-ready");
  });
  it("rejects malformed payload", async () => {
    const res = await request(app).post("/api/analytics/qlik-api-import").send({ apps: "bad" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/ai-assistant (Wave 18)", () => {
  it("classifies expression questions and returns DAX guidance", async () => {
    const res = await request(app).post("/api/analytics/ai-assistant").send({ question: "How do I convert Qlik expressions to DAX?" });
    expect(res.status).toBe(200);
    expect(res.body.category).toBe("expression");
    expect(res.body.title).toContain("Expression");
    expect(res.body.followUpQuestions.length).toBeGreaterThan(0);
  });
  it("classifies security questions", async () => {
    const res = await request(app).post("/api/analytics/ai-assistant").send({ question: "How do I handle Section Access in Power BI?" });
    expect(res.body.category).toBe("security");
    expect(res.body.type).toBe("warning");
  });
  it("classifies timeline questions", async () => {
    const res = await request(app).post("/api/analytics/ai-assistant").send({ question: "How long will my migration take?" });
    expect(res.body.category).toBe("timeline");
  });
  it("falls back to general for unmatched questions", async () => {
    const res = await request(app).post("/api/analytics/ai-assistant").send({ question: "What is the weather today" });
    expect(res.body.category).toBe("general");
  });
  it("rejects empty question", async () => {
    const res = await request(app).post("/api/analytics/ai-assistant").send({ question: "" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/analytics/data-activator (Wave 18)", () => {
  const baseObj = { id: "o1", name: "Order", eventSource: "stream-1", properties: [], stateTracking: true };
  const baseConn = { id: "c1", name: "Eventstream", type: "fabric", status: "connected" as const };
  const validTrigger = {
    id: "t1", name: "High Order", objectId: "o1", conditionType: "threshold",
    condition: "value > X", threshold: "10000", actionType: "email",
    recipients: "ops@x.com", enabled: true, escalationEnabled: false, escalationMinutes: 0,
  };
  it("returns ready when fully valid", async () => {
    const res = await request(app).post("/api/analytics/data-activator").send({
      objects: [baseObj], triggers: [validTrigger], connections: [baseConn],
    });
    expect(res.status).toBe(200);
    expect(res.body.readinessLevel).toBe("ready");
    expect(res.body.recommendations).toContain("Data Activator configuration is production-ready");
  });
  it("flags orphan triggers", async () => {
    const res = await request(app).post("/api/analytics/data-activator").send({
      objects: [baseObj], connections: [baseConn],
      triggers: [{ ...validTrigger, objectId: "missing" }],
    });
    expect(res.body.orphanTriggers).toHaveLength(1);
  });
  it("flags invalid thresholds and missing recipients", async () => {
    const res = await request(app).post("/api/analytics/data-activator").send({
      objects: [baseObj], connections: [baseConn],
      triggers: [
        { ...validTrigger, id: "t1", threshold: "  " },
        { ...validTrigger, id: "t2", recipients: "" },
      ],
    });
    expect(res.body.invalidThresholds).toHaveLength(1);
    expect(res.body.missingRecipients).toHaveLength(1);
  });
  it("flags escalation gaps and disconnected integrations", async () => {
    const res = await request(app).post("/api/analytics/data-activator").send({
      objects: [baseObj],
      connections: [{ ...baseConn, status: "disconnected" as const }],
      triggers: [{ ...validTrigger, escalationEnabled: true, escalationMinutes: 0 }],
    });
    expect(res.body.escalationGaps).toHaveLength(1);
    expect(res.body.disconnectedConnections).toBe(1);
  });
  it("flags unused objects", async () => {
    const res = await request(app).post("/api/analytics/data-activator").send({
      objects: [baseObj, { ...baseObj, id: "o2", name: "Unused" }],
      triggers: [validTrigger], connections: [baseConn],
    });
    expect(res.body.unusedObjects).toHaveLength(1);
    expect(res.body.unusedObjects[0].name).toBe("Unused");
  });
});

describe("POST /api/analytics/mobile-preview (Wave 18)", () => {
  const goodDash = {
    id: "d1", name: "Good", issues: [],
    touchAreas: [{ size: "adequate" as const }, { size: "adequate" as const }],
    textAnalysis: { smallTextCount: 0, goodTextCount: 20 },
    performance: { loadTime: 1.5, interactiveTime: 2.0 },
  };
  const badDash = {
    id: "d2", name: "Bad",
    issues: [{ severity: "error" as const }, { severity: "warning" as const }, { severity: "warning" as const }],
    touchAreas: [{ size: "too-small" as const }, { size: "too-small" as const }, { size: "small" as const }],
    textAnalysis: { smallTextCount: 8, goodTextCount: 4 },
    performance: { loadTime: 5.0, interactiveTime: 7.0 },
  };
  it("scores mobile-ready dashboards highly", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: [goodDash] });
    expect(res.status).toBe(200);
    expect(res.body.perDashboard[0].level).toBe("ready");
    expect(res.body.readyForMobile).toBe(1);
  });
  it("flags problem dashboards as not-ready", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: [badDash] });
    expect(res.body.perDashboard[0].level).toBe("not-ready");
    expect(res.body.notReady).toBe(1);
    expect(res.body.topRecommendations.some((r: string) => r.includes("critical"))).toBe(true);
  });
  it("identifies top issue per dashboard", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: [badDash] });
    expect(res.body.perDashboard[0].topIssue).toContain("critical");
  });
  it("computes average score across dashboards", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: [goodDash, badDash] });
    expect(res.body.totalDashboards).toBe(2);
    expect(res.body.averageScore).toBeGreaterThan(0);
    expect(res.body.averageScore).toBeLessThan(100);
  });
  it("returns ready message for empty input", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: [] });
    expect(res.body.totalDashboards).toBe(0);
    expect(res.body.topRecommendations).toContain("All dashboards are mobile-ready");
  });
  it("rejects malformed payload", async () => {
    const res = await request(app).post("/api/analytics/mobile-preview").send({ dashboards: "bad" });
    expect(res.status).toBe(400);
  });
});
