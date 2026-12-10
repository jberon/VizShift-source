import { describe, it, expect } from "vitest";
import {
  BRONZE_CONTRACT,
  buildLandingRequirements,
  landingRequirementsToCsv,
  landingRequirementsToXlsx,
  sanitizeSheetName,
} from "./landingRequirements-pure";
import type { ConversionJob, ConversionReport } from "@shared/schema";

type MFidelity = NonNullable<ConversionReport["mFidelity"]>;

function mkJob(
  id: string,
  name: string,
  opts: {
    status?: string;
    mFidelity?: Partial<MFidelity> | null;
    /** null = no report at all; undefined defaults to a report iff mFidelity given */
    report?: null;
  } = {},
): ConversionJob {
  const report =
    opts.report === null || opts.mFidelity == null
      ? null
      : ({
          summary: {
            totalFields: 0,
            convertedFields: 0,
            warningsCount: 0,
            errorsCount: 0,
            recordsProcessed: 0,
          },
          mFidelity: {
            tables: [],
            dataSources: [],
            counts: { real: 0, placeholder: 0 },
            ...opts.mFidelity,
          },
        } as ConversionReport);
  return {
    id,
    name,
    status: opts.status ?? "completed",
    conversionReport: report,
  } as ConversionJob;
}

const sqlSource = (over: Record<string, unknown> = {}) => ({
  name: "fact_sales.qvd",
  type: "file",
  kind: "qvd",
  upstreamKind: "sql_server",
  registryBound: true,
  server: "edw-prod.corp.example.org",
  database: "ClaimsDW",
  schema: "dbo",
  sourceTable: "fact_sales",
  ...over,
});

describe("buildLandingRequirements — grouping & ordering", () => {
  it("orders landing items by distinct apps affected, then alphabetically", () => {
    const three = (n: string) =>
      mkJob(n, `App ${n}`, {
        mFidelity: { dataSources: [sqlSource({ sourceTable: "big_table", name: `s${n}` })] },
      });
    const one = mkJob("j4", "App j4", {
      mFidelity: {
        dataSources: [
          sqlSource({ sourceTable: "beta", name: "b" }),
          sqlSource({ sourceTable: "alpha", name: "a" }),
        ],
      },
    });
    const two = (n: string) =>
      mkJob(n, `App ${n}`, {
        mFidelity: { dataSources: [sqlSource({ sourceTable: "mid_table", name: `m${n}` })] },
      });

    const lr = buildLandingRequirements([three("j1"), three("j2"), three("j3"), one, two("j5"), two("j6")]);
    expect(lr.landingOrder.map((i) => [i.object, i.appCount])).toEqual([
      ["dbo.big_table", 3],
      ["dbo.mid_table", 2],
      ["dbo.alpha", 1], // tie with beta → alphabetical
      ["dbo.beta", 1],
    ]);
    expect(lr.openQuestions).toEqual([]);
    expect(lr.basis).toEqual({ analyzedApps: 6, totalApps: 6 });
  });

  it("groups the same table case-insensitively across apps and dedupes per app", () => {
    const a = mkJob("a", "Claims A", {
      mFidelity: {
        dataSources: [
          sqlSource(),
          sqlSource({ name: "dup-in-same-app" }), // same identity twice in one app
        ],
      },
    });
    const b = mkJob("b", "Claims B", {
      mFidelity: {
        dataSources: [
          sqlSource({
            server: "EDW-PROD.CORP.EXAMPLE.ORG",
            database: "claimsdw",
            schema: "DBO",
            sourceTable: "Fact_Sales",
            name: "other",
          }),
        ],
      },
    });
    const lr = buildLandingRequirements([a, b]);
    expect(lr.landingOrder).toHaveLength(1);
    expect(lr.landingOrder[0].appCount).toBe(2);
    expect(lr.landingOrder[0].apps.map((x) => x.name).sort()).toEqual(["Claims A", "Claims B"]);
  });

  it("splits cloud-reachable sources from on-prem ones and flags via-QVD", () => {
    const j = mkJob("j", "Mixed", {
      mFidelity: {
        dataSources: [
          sqlSource(), // on-prem sql via QVD mapping
          {
            name: "native",
            type: "sql",
            kind: "sql_server",
            server: "edw-prod.corp.example.org",
            database: "ClaimsDW",
            schema: "dbo",
            sourceTable: "fact_sales",
          }, // same identity, native (not via QVD)
          {
            name: "enc.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "fabric_warehouse",
            registryBound: true,
            server: "ws.fabric.microsoft.com",
            database: "GoldWH",
            schema: "dbo",
            sourceTable: "Enc",
          },
          { name: "daily.csv", type: "file", kind: "csv", filePath: "https://example.org/d.csv" },
          {
            name: "fact.parquet",
            type: "file",
            kind: "qvd",
            upstreamKind: "parquet",
            registryBound: true,
            filePath: "\\\\share\\gold\\fact.parquet",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder.map((i) => i.object).sort()).toEqual(
      ["\\\\share\\gold\\fact.parquet", "dbo.fact_sales"].sort(),
    );
    const sales = lr.landingOrder.find((i) => i.object === "dbo.fact_sales")!;
    expect(sales.appCount).toBe(1); // same app twice = one app
    expect(sales.viaQvd).toBe(true); // at least one path via QVD
    expect(lr.alreadyCloud.map((i) => i.object).sort()).toEqual(["dbo.Enc", "https://example.org/d.csv"]);
    expect(lr.alreadyCloud.every((i) => i.gateway === "not_required")).toBe(true);
  });
});

describe("buildLandingRequirements — open questions (honesty)", () => {
  it("unmapped QVD → one typed question with producer facts, never a duplicate manual row", () => {
    const mk = (jid: string, app: string) =>
      mkJob(jid, app, {
        mFidelity: {
          tables: [
            {
              tableName: "Orders",
              fidelity: "placeholder",
              sourceKind: "qvd",
              reason: "qvd_requires_upstream_conversion",
              qvdBasename: "Orders.qvd",
              guidance: { kind: "produced_by_job", producerJobName: "Nightly ETL" },
            },
          ],
          dataSources: [
            {
              name: "Manual review: Orders",
              type: "other",
              kind: "qvd",
              requiresManualCompletion: true,
              reason: "qvd_requires_upstream_conversion",
            },
          ],
        },
      });
    const lr = buildLandingRequirements([mk("j1", "App One"), mk("j2", "App Two")]);
    expect(lr.openQuestions).toHaveLength(1);
    const q = lr.openQuestions[0];
    expect(q.type).toBe("unmapped_qvd");
    expect(q.object).toBe("Orders.qvd");
    expect(q.appCount).toBe(2);
    expect(q.detail).toContain("No registry mapping");
    expect(q.detail).toContain('"Nightly ETL"');
    // never guessed into the landing list
    expect(lr.landingOrder).toEqual([]);
  });

  it("ambiguous QVD → candidates listed verbatim, no manual_review duplicate", () => {
    const j = mkJob("j", "Sales App", {
      mFidelity: {
        tables: [
          {
            tableName: "Sales",
            fidelity: "placeholder",
            sourceKind: "qvd",
            reason: "qvd_registry_ambiguous",
            qvdBasename: "Sales_2026.qvd",
            guidance: {
              kind: "registry_ambiguous",
              ambiguousPatterns: ["Sales_*.qvd @ /data/out", "Sales_*.qvd @ /archive"],
            },
          },
        ],
        dataSources: [
          {
            name: "Manual review: Sales",
            type: "other",
            kind: "qvd",
            requiresManualCompletion: true,
            reason: "qvd_registry_ambiguous",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.openQuestions).toHaveLength(1);
    const q = lr.openQuestions[0];
    expect(q.type).toBe("ambiguous_qvd");
    expect(q.candidates).toEqual(["Sales_*.qvd @ /data/out", "Sales_*.qvd @ /archive"]);
    expect(q.detail).toContain("did NOT bind");
  });

  it("non-QVD manual review keeps its reason; identity gaps and unclear paths are questions, not guesses", () => {
    const j = mkJob("j", "Estate", {
      mFidelity: {
        dataSources: [
          {
            name: "Manual review: WebData",
            type: "other",
            kind: "rest",
            requiresManualCompletion: true,
            reason: "custom_connector_rest",
          },
          {
            name: "OurSqlServer",
            type: "sql",
            kind: "sql_server",
            connectionName: "OurSqlServer",
            parameterNames: ["P_OurSqlServer_Server", "P_OurSqlServer_Database"],
          },
          { name: "OldConn", type: "sql", kind: "sql_server" },
          { name: "ref.csv", type: "file", kind: "csv", filePath: "lib://Files/ref.csv" },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder).toEqual([]);
    const types = lr.openQuestions.map((q) => q.type).sort();
    expect(types).toEqual(["identity_missing", "identity_missing", "manual_review", "path_unclear"]);
    const manual = lr.openQuestions.find((q) => q.type === "manual_review")!;
    expect(manual.object).toBe("WebData");
    expect(manual.detail).toContain("custom_connector_rest");
    const params = lr.openQuestions.find((q) => q.object === "OurSqlServer")!;
    expect(params.detail).toContain("P_OurSqlServer_Server");
    const legacy = lr.openQuestions.find((q) => q.object === "OldConn")!;
    expect(legacy.detail).toContain("predates source-identity capture");
    const lib = lr.openQuestions.find((q) => q.type === "path_unclear")!;
    expect(lib.detail.length).toBeGreaterThan(0);
  });

  it("jobs without analysis are listed, never silently dropped", () => {
    const analyzed = mkJob("a", "Analyzed", {
      mFidelity: { dataSources: [sqlSource()] },
    });
    const noReport = mkJob("b", "No Report", { report: null, status: "failed" });
    const lr = buildLandingRequirements([analyzed, noReport]);
    expect(lr.basis).toEqual({ analyzedApps: 1, totalApps: 2 });
    expect(lr.notAnalyzed).toHaveLength(1);
    expect(lr.notAnalyzed[0]).toMatchObject({ name: "No Report", status: "failed" });
    expect(lr.notAnalyzed[0].detail).toContain("No load-script analysis");
  });

  it("empty estate → empty sections, zero basis, valid CSV", () => {
    const lr = buildLandingRequirements([]);
    expect(lr.landingOrder).toEqual([]);
    expect(lr.alreadyCloud).toEqual([]);
    expect(lr.openQuestions).toEqual([]);
    expect(lr.basis).toEqual({ analyzedApps: 0, totalApps: 0 });
    const csv = landingRequirementsToCsv(lr);
    // Task #465 — the contract states what the spec means, so even an empty
    // export carries its terms: header + one row per contract statement.
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(1 + BRONZE_CONTRACT.statements.length);
    expect(lines.slice(1).every((l) => l.startsWith("bronze_contract,"))).toBe(true);
  });
});

describe("buildLandingRequirements — evidence-identity grouping (review round)", () => {
  const ambiguousJob = (jid: string, appName: string, patterns: string[]) =>
    mkJob(jid, appName, {
      mFidelity: {
        tables: [
          {
            tableName: "Sales",
            fidelity: "placeholder",
            sourceKind: "qvd",
            reason: "qvd_registry_ambiguous",
            qvdBasename: "Sales.qvd",
            guidance: { kind: "registry_ambiguous", ambiguousPatterns: patterns },
          },
        ],
        dataSources: [
          {
            name: "Manual review: Sales",
            type: "other",
            kind: "qvd",
            requiresManualCompletion: true,
            reason: "qvd_registry_ambiguous",
          },
        ],
      },
    });

  it("same QVD with DIFFERENT candidate sets across reports stays two rows, each with its own apps", () => {
    const lr = buildLandingRequirements([
      ambiguousJob("j1", "App One", ["Sales_*.qvd @ /data/out", "Sales_*.qvd @ /archive"]),
      ambiguousJob("j2", "App Two", ["Sales_*.qvd @ /data/out", "Sales_*.qvd @ /archive", "Sales_*.qvd @ /tmp"]),
    ]);
    expect(lr.openQuestions).toHaveLength(2);
    const twoCand = lr.openQuestions.find((q) => q.candidates?.length === 2)!;
    const threeCand = lr.openQuestions.find((q) => q.candidates?.length === 3)!;
    expect(twoCand.apps.map((a) => a.name)).toEqual(["App One"]);
    expect(threeCand.apps.map((a) => a.name)).toEqual(["App Two"]);
    expect(threeCand.candidates).toContain("Sales_*.qvd @ /tmp");
  });

  it("same QVD with the SAME candidate set (any order) merges into one row", () => {
    const lr = buildLandingRequirements([
      ambiguousJob("j1", "App One", ["A @ /x", "B @ /y"]),
      ambiguousJob("j2", "App Two", ["B @ /y", "A @ /x"]),
    ]);
    expect(lr.openQuestions).toHaveLength(1);
    expect(lr.openQuestions[0].appCount).toBe(2);
    expect(lr.openQuestions[0].candidates).toEqual(["A @ /x", "B @ /y"]);
  });

  it("same unmapped QVD with DIFFERENT producer facts stays two rows; identical facts merge", () => {
    const unmapped = (jid: string, appName: string, guidance: Record<string, unknown> | undefined) =>
      mkJob(jid, appName, {
        mFidelity: {
          tables: [
            {
              tableName: "Orders",
              fidelity: "placeholder",
              sourceKind: "qvd",
              reason: "qvd_requires_upstream_conversion",
              qvdBasename: "Orders.qvd",
              guidance,
            },
          ],
          dataSources: [
            {
              name: "Manual review: Orders",
              type: "other",
              kind: "qvd",
              requiresManualCompletion: true,
              reason: "qvd_requires_upstream_conversion",
            },
          ],
        },
      });
    const lr = buildLandingRequirements([
      unmapped("j1", "App One", { kind: "produced_by_job", producerJobName: "Nightly ETL" }),
      unmapped("j2", "App Two", { kind: "produced_by_app", producerApp: "Finance.qvw" }),
      unmapped("j3", "App Three", { kind: "produced_by_job", producerJobName: "Nightly ETL" }),
    ]);
    expect(lr.openQuestions).toHaveLength(2);
    const jobRow = lr.openQuestions.find((q) => q.detail.includes("Nightly ETL"))!;
    const appRow = lr.openQuestions.find((q) => q.detail.includes("Finance.qvw"))!;
    expect(jobRow.apps.map((a) => a.name).sort()).toEqual(["App One", "App Three"]);
    expect(appRow.apps.map((a) => a.name)).toEqual(["App Two"]);
  });
});

describe("buildLandingRequirements — drift resilience (review round)", () => {
  it("a QVD dataSources row WITHOUT its tables row still becomes a typed question (never dropped)", () => {
    const j = mkJob("j", "Drifted", {
      mFidelity: {
        tables: [], // table-level rows missing entirely (legacy/drifted report)
        dataSources: [
          {
            name: "Manual review: Orders",
            type: "other",
            kind: "qvd",
            requiresManualCompletion: true,
            reason: "qvd_requires_upstream_conversion",
          },
          {
            name: "Manual review: Sales",
            type: "other",
            kind: "qvd",
            requiresManualCompletion: true,
            reason: "qvd_registry_ambiguous",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(
      lr.openQuestions.map((q) => [q.type, q.object]).sort(),
    ).toEqual(
      [
        ["ambiguous_qvd", "Sales"],
        ["unmapped_qvd", "Orders"],
      ].sort(),
    );
    expect(lr.apps[0].sources).toHaveLength(2);
    expect(lr.landingOrder).toEqual([]);
  });

  it("duplicate-named sources with different facts never cross-attribute kind flags", () => {
    // Raw order puts the cloud CSV first; the manifest sorts gateway-required
    // first, so naive order-based consumption would swap the two rows.
    const j = mkJob("j", "Dups", {
      mFidelity: {
        dataSources: [
          { name: "dup", type: "file", kind: "csv", filePath: "https://x.org/dup.csv" },
          sqlSource({ name: "dup" }),
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder).toHaveLength(1);
    expect(lr.landingOrder[0].viaQvd).toBe(true); // the sql-bound row came via a QVD
    expect(lr.alreadyCloud).toHaveLength(1);
    expect(lr.alreadyCloud[0].viaQvd).toBe(false); // the plain https CSV did not
  });

  it("label collisions (same table name on two servers) stay two deterministic items", () => {
    const j = mkJob("j", "Two Servers", {
      mFidelity: {
        dataSources: [
          sqlSource({ server: "edw-b.example.org", name: "s1" }),
          sqlSource({ server: "edw-a.example.org", name: "s2" }),
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder).toHaveLength(2);
    expect(lr.landingOrder.map((i) => i.object)).toEqual(["dbo.fact_sales", "dbo.fact_sales"]);
    // equal impact + equal label → full identity key breaks the tie
    expect(lr.landingOrder[0].server).toBe("edw-a.example.org");
    expect(lr.landingOrder[1].server).toBe("edw-b.example.org");
  });
});

describe("landingRequirementsToCsv", () => {
  const estate = () =>
    buildLandingRequirements([
      mkJob("j1", 'App "A", with comma', {
        mFidelity: {
          dataSources: [
            sqlSource({ sourceTable: "=HYPERLINK(evil)" }),
            { name: "daily.csv", type: "file", kind: "csv", filePath: "https://x.org/d.csv" },
            {
              name: "Manual review: WebData",
              type: "other",
              kind: "rest",
              requiresManualCompletion: true,
              reason: "custom_connector_rest",
            },
          ],
        },
      }),
      mkJob("j2", "Bare", { report: null, status: "pending" }),
    ]);

  it("emits ranked must_land rows, cloud rows, questions, and not-analyzed rows", () => {
    const csv = landingRequirementsToCsv(estate());
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe(
      "category,rank,object,kind,server,database,schema,table_or_path,dashboards_affected,dashboards,question_type,detail,suggested_landing_table,landing_target_basis,landing_target_note,columns_from_qvd_header,column_evidence,refresh_evidence",
    );
    expect(lines.filter((l) => l.startsWith("must_land,1,")).length).toBe(1);
    expect(csv).toContain("already_cloud");
    expect(csv).toContain("open_question");
    expect(csv).toContain("custom_connector_rest");
    expect(csv).toContain("not_analyzed");
    expect(csv).not.toContain("undefined");
  });

  it("defends against CSV formula injection and quotes RFC4180-style", () => {
    const csv = landingRequirementsToCsv(estate());
    // leading '=' neutralized with a quote prefix
    expect(csv).toContain("'=HYPERLINK(evil)");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    // app name with quote+comma survives quoted-and-doubled
    expect(csv).toContain('"App ""A"", with comma"');
  });
});

describe("sanitizeSheetName", () => {
  it("strips invalid chars, trims to 31, and dedupes with numeric suffixes", () => {
    const taken = new Set<string>();
    expect(sanitizeSheetName("Claims: Q1/Q2 *Analysis*", taken)).toBe("Claims Q1 Q2 Analysis");
    const long = "An Extremely Long Dashboard Name That Overflows";
    const first = sanitizeSheetName(long, taken);
    expect(first.length).toBeLessThanOrEqual(31);
    const second = sanitizeSheetName(long, taken);
    expect(second).not.toBe(first);
    expect(second.endsWith("(2)")).toBe(true);
    expect(second.length).toBeLessThanOrEqual(31);
    expect(sanitizeSheetName("", taken)).toBe("App");
  });

  it("an app literally named like a fixed sheet cannot collide with it", () => {
    const taken = new Set<string>();
    expect(sanitizeSheetName("Summary", taken)).toBe("Summary");
    expect(sanitizeSheetName("Summary", taken)).toBe("Summary (2)");
  });
});

describe("landingRequirementsToXlsx", () => {
  it("builds the workbook with fixed sheets + one per app, honest counts on Summary", async () => {
    const lr = buildLandingRequirements([
      mkJob("j1", "Claims: Q1/Q2 *Analysis* Extremely Long Name", {
        mFidelity: {
          dataSources: [
            sqlSource(),
            { name: "daily.csv", type: "file", kind: "csv", filePath: "https://x.org/d.csv" },
          ],
        },
      }),
      mkJob("j2", "Bare", { report: null, status: "pending" }),
    ]);
    const buf = await landingRequirementsToXlsx(lr);
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);

    const names = wb.worksheets.map((w) => w.name);
    expect(names).toContain("Summary");
    expect(names).toContain("Landing order");
    expect(names).toContain("Already cloud");
    expect(names).toContain("Open questions");
    expect(names).toContain("Not analyzed");
    // per-app sheet, sanitized + truncated
    const appSheet = names.find((n) => n.startsWith("Claims Q1 Q2"));
    expect(appSheet).toBeDefined();
    expect(appSheet!.length).toBeLessThanOrEqual(31);

    const landing = wb.getWorksheet("Landing order")!;
    expect(landing.getCell("A2").value).toBe(1); // rank
    expect(String(landing.getCell("B2").value)).toContain("dbo.fact_sales");
    expect(String(landing.getCell("B2").value)).toContain("(via QVD)");

    const summary = wb.getWorksheet("Summary")!;
    const summaryText: string[] = [];
    summary.eachRow((row) => {
      row.eachCell((cell) => summaryText.push(String(cell.value)));
    });
    const joined = summaryText.join(" | ");
    expect(joined).toContain("nothing is estimated");
    expect(joined).toContain("1 of 2 conversion jobs");
  });
});

// ─── Task #449 — QVD-inventory confidence ────────────────────────────────────

const VAR_SCRIPT_449 =
  "SET vDir = lib://Extracts;\nLOAD A FROM [$(vDir)/Sales.qvd] (qvd);";
const CLEAN_SCRIPT_449 = "LOAD A FROM [lib://Extracts/Sales.qvd] (qvd);";

function mkScriptJob(id: string, name: string, loadScript: string): ConversionJob {
  const j = mkJob(id, name, { mFidelity: {} });
  (j.conversionReport as { qvdMetadata?: unknown }).qvdMetadata = {
    tableName: "T",
    creator: "c",
    creationTime: "2026-01-01",
    recordCount: 1,
    fieldCount: 1,
    loadScript,
  };
  return j;
}

describe("buildLandingRequirements — QVD inventory status (Task #449)", () => {
  it("flags variable-built scripts as unconfirmed and lists them by app", () => {
    const lr = buildLandingRequirements([mkScriptJob("j1", "VarApp", VAR_SCRIPT_449)]);
    expect(lr.apps[0].qvdInventory.status).toBe("unconfirmed");
    expect(lr.inventoryUnconfirmed.map((a) => a.name)).toEqual(["VarApp"]);
    expect(lr.inventoryUnconfirmed[0].detail).toContain("variable expansion");
  });

  it("clean scripts and report-less jobs never enter the category", () => {
    const lr = buildLandingRequirements([
      mkScriptJob("j1", "CleanApp", CLEAN_SCRIPT_449),
      mkJob("j2", "Bare", { report: null }),
    ]);
    expect(lr.apps[0].qvdInventory.status).toBe("auto");
    expect(lr.inventoryUnconfirmed).toEqual([]);
  });

  it("a fresh confirmation flips to confirmed; a stale one stays unconfirmed", async () => {
    const { hashLoadScript } = await import("../services/qvdInventoryStatus");
    const fresh = buildLandingRequirements([mkScriptJob("j1", "VarApp", VAR_SCRIPT_449)], {
      inventoryReviews: new Map([["j1", { scriptSha256: hashLoadScript(VAR_SCRIPT_449) }]]),
    });
    expect(fresh.apps[0].qvdInventory.status).toBe("confirmed");
    expect(fresh.inventoryUnconfirmed).toEqual([]);

    const stale = buildLandingRequirements([mkScriptJob("j1", "VarApp", VAR_SCRIPT_449)], {
      inventoryReviews: new Map([["j1", { scriptSha256: "0".repeat(64) }]]),
    });
    expect(stale.apps[0].qvdInventory.status).toBe("unconfirmed");
    expect(stale.inventoryUnconfirmed).toHaveLength(1);
  });

  it("CSV rows, XLSX sheet + summary count + per-app banner carry the caveat", async () => {
    const lr = buildLandingRequirements([mkScriptJob("j1", "VarApp", VAR_SCRIPT_449)]);
    const csv = landingRequirementsToCsv(lr);
    const row = csv.split("\n").find((l) => l.startsWith("inventory_unconfirmed"));
    expect(row).toBeTruthy();
    expect(row).toContain("qvd_inventory_unconfirmed");
    expect(row).toContain("VarApp");

    const buf = await landingRequirementsToXlsx(lr);
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toContain("Unconfirmed QVD lists");
    const summary = wb.getWorksheet("Summary");
    let count: number | null = null;
    summary!.eachRow((r) => {
      if (r.getCell(1).value === "Apps with unconfirmed QVD inventory") {
        count = Number(r.getCell(2).value);
      }
    });
    expect(count).toBe(1);
    const appSheet = wb.getWorksheet("VarApp");
    expect(String(appSheet!.getRow(1).getCell(1).value)).toMatch(
      /^QVD inventory unconfirmed/,
    );
  });
});

// ─── Task #465 — movement spec (landing target, columns, refresh evidence) ──

type Mapping465 = { sourceField: string; sourceType: string; targetField: string; targetType: string };

const MAPPING_465: Mapping465[] = [
  { sourceField: "ClaimID", sourceType: "INTEGER", targetField: "ClaimID", targetType: "Int64" },
  { sourceField: "Amount", sourceType: "MONEY", targetField: "Amount", targetType: "Decimal" },
];

/** A standalone .qvd conversion: one table stamped standalone_upload, one
 * registry-bound dataSources row, persisted dataTypeMapping + qvdMetadata —
 * the ONLY shape whose column list may be attributed to a landing item. */
function mkStandaloneQvdJob(
  id: string,
  name: string,
  opts: {
    ds?: Record<string, unknown>;
    mapping?: Mapping465[];
    creationTime?: string;
    /** null = omit provenance entirely (legacy report shape). */
    provenance?: "standalone_upload" | "in_app_load" | null;
  } = {},
): ConversionJob {
  const j = mkJob(id, name, {
    mFidelity: {
      tables: [
        {
          tableName: "fact_sales",
          fidelity: "real",
          sourceKind: "qvd",
          ...(opts.provenance === null
            ? {}
            : { provenance: opts.provenance ?? ("standalone_upload" as const) }),
          qvdBasename: "fact_sales.qvd",
        },
      ],
      dataSources: [sqlSource(opts.ds)],
      counts: { real: 1, placeholder: 0 },
    },
  });
  const rep = j.conversionReport as unknown as {
    dataTypeMapping?: Mapping465[];
    qvdMetadata?: Record<string, unknown>;
  };
  rep.dataTypeMapping = opts.mapping ?? MAPPING_465;
  rep.qvdMetadata = {
    tableName: "fact_sales",
    creator: "QlikServer",
    creationTime: opts.creationTime ?? "2026-07-01 04:12:00",
    recordCount: 123456,
    fieldCount: rep.dataTypeMapping.length,
  };
  return j;
}

describe("buildLandingRequirements — movement spec (Task #465)", () => {
  it("standalone QVD conversion → suggested table, header columns, freshness hint", () => {
    const lr = buildLandingRequirements([mkStandaloneQvdJob("j1", "Claims QVD")]);
    expect(lr.landingOrder).toHaveLength(1);
    const it0 = lr.landingOrder[0];
    expect(it0.landingTarget).toMatchObject({ suggested: "dbo.fact_sales", basis: "source_table" });
    expect(it0.columnEvidence?.status).toBe("from_qvd_header");
    expect(it0.columnEvidence?.columns).toEqual([
      { name: "ClaimID", qlikType: "INTEGER", powerBiType: "Int64" },
      { name: "Amount", qlikType: "MONEY", powerBiType: "Decimal" },
    ]);
    expect(it0.columnEvidence?.recordCount).toBe(123456);
    expect(it0.columnEvidence?.sourceQvd).toBe("fact_sales.qvd");
    expect(it0.columnEvidence?.note).toContain("data pages were never sampled");
    expect(it0.refreshEvidence?.status).toBe("qvd_copy_timestamp");
    expect(it0.refreshEvidence?.qvdCopyTimestamp).toBe("2026-07-01 04:12:00");
    expect(it0.refreshEvidence?.note).toContain("QMC scheduler");
    expect(it0.refreshEvidence?.note).toContain("treat as approximate");
    expect(lr.bronzeContract.title).toBe("Bronze landing contract");
    expect(lr.bronzeContract.statements.length).toBeGreaterThanOrEqual(4);
  });

  it("in-app QVD (no converted copy) → explicit unknown; cloud rows carry no spec fields", () => {
    const j = mkJob("j1", "App", {
      mFidelity: {
        dataSources: [
          sqlSource(),
          sqlSource({
            name: "wh",
            upstreamKind: "fabric_warehouse",
            server: "wh.fabric.microsoft.com",
            database: "GoldWH",
            sourceTable: "dim_date",
          }),
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder).toHaveLength(1);
    const it0 = lr.landingOrder[0];
    expect(it0.landingTarget).toMatchObject({ suggested: "dbo.fact_sales", basis: "source_table" });
    expect(it0.columnEvidence?.status).toBe("unknown");
    expect(it0.columnEvidence?.note).toContain("Convert the QVD file itself");
    expect(it0.refreshEvidence?.status).toBe("unknown");
    expect(lr.alreadyCloud).toHaveLength(1);
    expect(lr.alreadyCloud[0].landingTarget).toBeUndefined();
    expect(lr.alreadyCloud[0].columnEvidence).toBeUndefined();
    expect(lr.alreadyCloud[0].refreshEvidence).toBeUndefined();
  });

  it("app jobs' mixed dataTypeMapping is never attributed to any source", () => {
    const j = mkJob("j1", "TwoTables", {
      mFidelity: {
        dataSources: [sqlSource(), sqlSource({ name: "other.qvd", sourceTable: "dim_member" })],
      },
    });
    (j.conversionReport as unknown as { dataTypeMapping?: unknown }).dataTypeMapping =
      MAPPING_465;
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder).toHaveLength(2);
    for (const item of lr.landingOrder) {
      expect(item.columnEvidence?.status).toBe("unknown");
    }
  });

  it("legacy standalone report WITHOUT provenance → no column claim (honest degradation)", () => {
    const lr = buildLandingRequirements([
      mkStandaloneQvdJob("j1", "Legacy", { provenance: null }),
    ]);
    expect(lr.landingOrder[0].columnEvidence?.status).toBe("unknown");
  });

  it("direct (non-QVD) DB source → unknown says the upstream table defines the columns", () => {
    const j = mkJob("j1", "Direct", {
      mFidelity: {
        dataSources: [
          {
            name: "Orders",
            type: "database",
            kind: "sql_server",
            server: "sql01.corp.example.org",
            database: "Sales",
            schema: "dbo",
            sourceTable: "orders",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    expect(lr.landingOrder[0].viaQvd).toBe(false);
    expect(lr.landingOrder[0].columnEvidence?.note).toContain(
      "read directly from the upstream system",
    );
  });

  it("naming bases: file basename sanitized; unverifiable labels and ODBC queries get NO name", () => {
    const j = mkJob("j1", "Bases", {
      mFidelity: {
        dataSources: [
          {
            name: "daily",
            type: "file",
            kind: "csv",
            filePath: "C:\\extracts\\2024 daily extract.csv",
          },
          // Stored `name` may be a CONNECTION name (conversion builder
          // prefers connectionName) — never suggest a table from it.
          { name: "EDW_PROD_CONN", type: "database", kind: "sql_server", server: "s", database: "d" },
          { name: "Pull", type: "database", kind: "odbc", dsn: "CorpDSN" },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    const byObject: Record<string, { suggested?: string; basis: string; note: string }> = {};
    for (const x of lr.landingOrder) {
      byObject[x.object] = x.landingTarget!;
    }
    const file = byObject["C:\\extracts\\2024 daily extract.csv"];
    expect(file.basis).toBe("file_basename");
    expect(file.suggested).toBe("dbo.t_2024_daily_extract");
    expect(file.note).toContain("Fabric Lakehouse default schema");
    expect(file.note).not.toContain("Warehouse");
    const conn = byObject["EDW_PROD_CONN"];
    expect(conn.basis).toBe("none");
    expect(conn.suggested).toBeUndefined();
    expect(conn.note).toContain("not verifiably a table name");
    const odbc = byObject["ODBC DSN: CorpDSN"];
    expect(odbc.basis).toBe("none");
    expect(odbc.suggested).toBeUndefined();
    expect(odbc.note).toContain("query-based ODBC");
  });

  it("identifier boundaries: 128-char digit-led names stay ≤128; punctuation rewrites are disclosed", () => {
    const longBase = "1" + "a".repeat(127); // digit-led, exactly 128 chars
    const j = mkJob("j1", "Bounds", {
      mFidelity: {
        dataSources: [
          { name: "big", type: "file", kind: "csv", filePath: `C:\\x\\${longBase}.csv` },
          {
            name: "punct",
            type: "database",
            kind: "sql_server",
            server: "s",
            database: "d",
            schema: "dbo",
            sourceTable: "fact.sales$",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    const byBasis: Record<string, { suggested?: string; note: string }> = {};
    for (const x of lr.landingOrder) byBasis[x.landingTarget!.basis] = x.landingTarget!;

    const file = byBasis.file_basename;
    const ident = file.suggested!.replace(/^dbo\./, "");
    expect(ident.length).toBeLessThanOrEqual(128);
    expect(ident.startsWith("t_1")).toBe(true);
    expect(file.note).toContain("adjusted to a valid Lakehouse identifier");

    const punct = byBasis.source_table;
    expect(punct.suggested).toBe("dbo.fact_sales");
    // The emitted name is NOT the source's literal name — the note says so.
    expect(punct.note).toContain("adjusted to a valid Lakehouse identifier");
    expect(punct.note).not.toContain("Keeps the source's own");
  });

  it("table recorded but schema absent → dbo disclosed as a default, distinct basis", () => {
    const j = mkJob("j1", "NoSchema", {
      mFidelity: {
        dataSources: [
          {
            name: "claims",
            type: "database",
            kind: "sql_server",
            server: "s",
            database: "d",
            sourceTable: "fact_claims",
          },
        ],
      },
    });
    const lr = buildLandingRequirements([j]);
    const t = lr.landingOrder[0].landingTarget!;
    expect(t.basis).toBe("source_table_default_schema");
    expect(t.suggested).toBe("dbo.fact_claims");
    expect(t.note).toContain("was not recorded");
    expect(t.note).toContain('Fabric Lakehouse default schema "dbo"');
    expect(t.note).not.toContain("Warehouse");
    expect(t.note).toContain("placeholder");
  });

  it("mixed timestamp formats: epoch decides the canonical copy, not string order", () => {
    // Lexicographically "2026-08-01T05..." > "2026-08-01 06..." (T > space),
    // but 06:00Z is the LATER instant — epoch comparison must pick it.
    const isoOlder = mkStandaloneQvdJob("j1", "ISO copy", {
      creationTime: "2026-08-01T05:00:00.000Z",
    });
    const spaceNewer = mkStandaloneQvdJob("j2", "Header copy", {
      creationTime: "2026-08-01 06:00:00",
      mapping: [
        ...MAPPING_465,
        { sourceField: "Region", sourceType: "TEXT", targetField: "Region", targetType: "Text" },
      ],
    });
    const lr = buildLandingRequirements([isoOlder, spaceNewer]);
    expect(lr.landingOrder).toHaveLength(1);
    expect(lr.landingOrder[0].refreshEvidence?.qvdCopyTimestamp).toBe("2026-08-01 06:00:00");
    expect(lr.landingOrder[0].columnEvidence?.columns).toHaveLength(3);
    expect(lr.landingOrder[0].columnEvidence?.conflictingCopies).toBe(true);
  });

  it("two converted copies disagreeing on columns → latest copy wins + CAUTION flag", () => {
    const older = mkStandaloneQvdJob("j1", "Old copy", { creationTime: "2026-06-01 00:00:00" });
    const newer = mkStandaloneQvdJob("j2", "New copy", {
      creationTime: "2026-08-01 00:00:00",
      mapping: [
        ...MAPPING_465,
        { sourceField: "Region", sourceType: "TEXT", targetField: "Region", targetType: "Text" },
      ],
    });
    const lr = buildLandingRequirements([older, newer]);
    expect(lr.landingOrder).toHaveLength(1);
    const ce = lr.landingOrder[0].columnEvidence!;
    expect(ce.columns).toHaveLength(3);
    expect(ce.conflictingCopies).toBe(true);
    expect(ce.note).toContain("DIFFERENT column list");
    expect(lr.landingOrder[0].refreshEvidence?.qvdCopyTimestamp).toBe("2026-08-01 00:00:00");
  });

  it("CSV: contract rows precede data; spec cells present; injection defense on column names", () => {
    const evil = mkStandaloneQvdJob("j1", "Evil", {
      mapping: [{ sourceField: "=EvilCol", sourceType: "TEXT", targetField: "E", targetType: "Text" }],
    });
    const csv = landingRequirementsToCsv(buildLandingRequirements([evil]));
    const lines = csv.trim().split("\n");
    expect(lines[1].startsWith("bronze_contract,")).toBe(true);
    const firstDataIdx = lines.findIndex((l) => l.startsWith("must_land,"));
    const contractIdxs = lines
      .map((l, i) => (l.startsWith("bronze_contract,") ? i : -1))
      .filter((i) => i >= 0);
    expect(contractIdxs[contractIdxs.length - 1]).toBeLessThan(firstDataIdx);
    const mustLand = lines[firstDataIdx];
    expect(mustLand).toContain("dbo.fact_sales");
    expect(mustLand).toContain("'=EvilCol (TEXT -> Text)");
    expect(csv).not.toMatch(/(^|,)=EvilCol/m);
  });

  it("CSV rows are self-describing: basis + disclosure note land beside every suggestion", () => {
    const j = mkJob("j1", "AllBases", {
      mFidelity: {
        dataSources: [
          sqlSource(), // schema+table recorded → source_table
          {
            name: "claims",
            type: "database",
            kind: "sql_server",
            server: "s",
            database: "d",
            sourceTable: "fact_claims",
          }, // table, no schema → default-schema placeholder
          {
            name: "daily",
            type: "file",
            kind: "csv",
            filePath: "C:\\extracts\\daily.csv",
          }, // file_basename
          { name: "Pull", type: "database", kind: "odbc", dsn: "CorpDSN" }, // none
        ],
      },
    });
    const csv = landingRequirementsToCsv(buildLandingRequirements([j]));
    const rows = csv.split("\n").filter((l) => l.startsWith("must_land,"));
    expect(rows).toHaveLength(4);
    const byNeedle = (needle: string) => rows.find((r) => r.includes(needle))!;
    const st = byNeedle("dbo.fact_sales");
    expect(st).toContain(",source_table,");
    expect(st).toContain("Keeps the source's own schema and table name");
    const def = byNeedle("dbo.fact_claims");
    expect(def).toContain(",source_table_default_schema,");
    expect(def).toContain("stands in as a placeholder");
    const file = byNeedle("dbo.daily");
    expect(file).toContain(",file_basename,");
    expect(file).toContain("Named after the source file");
    const none = byNeedle("CorpDSN");
    expect(none).toContain(",none,");
    expect(none).toContain("query-based ODBC");
  });

  it("XLSX: Summary carries the contract; Landing order sheet carries the spec columns", async () => {
    const lr = buildLandingRequirements([mkStandaloneQvdJob("j1", "Claims QVD")]);
    const buf = await landingRequirementsToXlsx(lr);
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const summaryText: string[] = [];
    wb.getWorksheet("Summary")!.eachRow((row) =>
      row.eachCell((c) => summaryText.push(String(c.value))),
    );
    expect(summaryText.join(" | ")).toContain("Bronze landing contract");
    const landing = wb.getWorksheet("Landing order")!;
    const header: string[] = [];
    landing.getRow(1).eachCell((c) => header.push(String(c.value)));
    expect(header).toContain("Suggested landing table");
    expect(header).toContain("Naming basis");
    expect(header).toContain("Naming note");
    expect(header).toContain("Columns (QVD header)");
    expect(header).toContain("Refresh evidence");
    expect(String(landing.getCell("J2").value)).toBe("dbo.fact_sales");
    expect(String(landing.getCell("K2").value)).toBe("source_table");
    expect(String(landing.getCell("L2").value)).toContain(
      "Keeps the source's own schema and table name",
    );
    expect(String(landing.getCell("M2").value)).toContain("ClaimID (INTEGER -> Int64)");
  });
});
