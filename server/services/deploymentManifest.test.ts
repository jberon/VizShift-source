import { describe, it, expect } from "vitest";
import {
  buildDeploymentManifest,
  renderDeploymentManifestMarkdown,
  kindSetupPrereqs,
  renderConnectionTicketText,
  type DeploymentManifest,
} from "../../shared/deploymentManifest";
import type { ConversionReport } from "../../shared/schema";

function mkReport(
  dataSources: NonNullable<ConversionReport["mFidelity"]>["dataSources"],
): ConversionReport {
  return {
    summary: {
      totalFields: 0,
      convertedFields: 0,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 0,
    },
    mFidelity: { tables: [], dataSources, counts: { real: 0, placeholder: 0 } },
  } as ConversionReport;
}

function md(m: DeploymentManifest): string {
  return renderDeploymentManifestMarkdown(m, {
    jobName: "Claims Dashboard",
    generatedAt: new Date("2026-08-20T12:00:00Z"),
  });
}

describe("buildDeploymentManifest — gateway classification", () => {
  it("fabric_warehouse (registry-bound) → cloud, Entra auth, endpoint in note, params listed", () => {
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "encounter_facts.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "fabric_warehouse",
          registryBound: true,
          server: "ws.datawarehouse.fabric.microsoft.com",
          database: "GoldWH",
          schema: "dbo",
          sourceTable: "EncounterFacts",
          parameterNames: [
            "P_ws_datawarehouse_fabric_microsoft_com_Server",
            "P_ws_datawarehouse_fabric_microsoft_com_GoldWH_Database",
          ],
        },
      ]),
    );
    expect(m.gatewayNeeded).toBe(false);
    const s = m.sources[0];
    expect(s.gateway).toBe("not_required");
    expect(s.effectiveKind).toBe("fabric_warehouse");
    expect(s.authMode).toContain("Entra");
    expect(s.gatewayNote).toContain("ws.datawarehouse.fabric.microsoft.com");
    expect(s.gatewayNote).toContain('"GoldWH"');
    expect(s.registryBound).toBe(true);
    expect(m.parameterNames).toHaveLength(2);
  });

  it("sql_server with captured identity → required + EXACT server/database match note + port", () => {
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "fact_sales.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "sql_server",
          registryBound: true,
          server: "edw-prod.corp.example.org",
          database: "ClaimsDW",
          parameterNames: ["P_edw_prod_corp_example_org_Server"],
        },
      ]),
    );
    expect(m.gatewayNeeded).toBe(true);
    const s = m.sources[0];
    expect(s.gateway).toBe("required");
    expect(s.gatewayNote).toContain('server "edw-prod.corp.example.org"');
    expect(s.gatewayNote).toContain('database "ClaimsDW"');
    expect(s.gatewayNote).toContain("EXACTLY");
    expect(s.gatewayNote).toContain("TCP 1433");
  });

  it("native sql_server without identity but WITH params → parameter-based note, no legacy gap", () => {
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "OurSqlServer",
          type: "sql",
          kind: "sql_server",
          connectionName: "OurSqlServer",
          parameterNames: ["P_OurSqlServer_Server", "P_OurSqlServer_Database"],
        },
      ]),
    );
    expect(m.hasLegacyGaps).toBe(false);
    expect(m.sources[0].gatewayNote).toContain("P_OurSqlServer_Server");
    expect(m.sources[0].gatewayNote).toContain("Manage Parameters");
  });

  it("legacy DB source (no identity, no params) → honest legacy-gap wording, flagged", () => {
    const m = buildDeploymentManifest(
      mkReport([{ name: "OldConn", type: "sql", kind: "sql_server" }]),
    );
    expect(m.hasLegacyGaps).toBe(true);
    expect(m.sources[0].gatewayNote).toContain("predates source-identity capture");
    expect(md(m)).toContain("do not guess connection strings");
  });

  it("odbc → DSN-on-gateway note; oracle → TNS resolution note", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "d.qvd", type: "file", kind: "qvd", upstreamKind: "odbc", registryBound: true, dsn: "TeradataDW" },
        { name: "o.qvd", type: "file", kind: "qvd", upstreamKind: "oracle", registryBound: true, tnsName: "EDW_PROD" },
      ]),
    );
    const odbc = m.sources.find((s) => s.effectiveKind === "odbc")!;
    expect(odbc.gateway).toBe("required");
    expect(odbc.gatewayNote).toContain('system DSN named "TeradataDW"');
    const ora = m.sources.find((s) => s.effectiveKind === "oracle")!;
    expect(ora.gatewayNote).toContain("tnsnames.ora");
  });

  it("file paths: UNC → required; https → not_required; lib:// → depends", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "fact.parquet", type: "file", kind: "qvd", upstreamKind: "parquet", registryBound: true, filePath: "\\\\share\\gold\\fact.parquet" },
        { name: "daily.csv", type: "file", kind: "csv", filePath: "https://example.org/exports/daily.csv" },
        { name: "Orders.qvd", type: "file", kind: "qvd", filePath: "lib://QVDs/Orders.qvd" },
      ]),
    );
    expect(m.sources.find((s) => s.displayName === "fact.parquet")?.gateway).toBe("required");
    expect(m.sources.find((s) => s.displayName === "daily.csv")?.gateway).toBe("not_required");
    const lib = m.sources.find((s) => s.displayName === "Orders.qvd")!;
    expect(lib.gateway).toBe("depends");
    expect(lib.gatewayNote).toContain("lib://");
  });

  it("Task #445: unresolved REST feed with auth/header blockers → credential re-entry step in the note", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "Manual review: Feed", type: "other", kind: "rest", requiresManualCompletion: true, reason: "rest_authenticated+rest_pagination" },
        { name: "Manual review: Keyed", type: "other", kind: "rest", requiresManualCompletion: true, reason: "rest_custom_headers" },
      ]),
    );
    for (const s of m.sources) {
      expect(s.unresolved).toBe(true);
      expect(s.gatewayNote).toContain("manual completion");
      expect(s.gatewayNote).toContain("NOT migrated");
      expect(s.gatewayNote).toContain("basic → Basic, ntlm/windows → Windows");
    }
  });

  it("Task #445: unresolved REST feed WITHOUT auth evidence → no phantom credential step", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "Manual review: Paged", type: "other", kind: "rest", requiresManualCompletion: true, reason: "rest_pagination" },
      ]),
    );
    expect(m.sources[0].gatewayNote).toContain("manual completion");
    expect(m.sources[0].gatewayNote).not.toContain("NOT migrated");
  });

  it("Task #445: rest authMode carries the authSchema → credential-type mapping", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "api.example.org", type: "rest_api", kind: "rest", filePath: "https://api.example.org/v1", parameterNames: ["P_api_example_org_Url"] },
      ]),
    );
    expect(m.sources[0].authMode).toContain("basic → Basic");
    expect(m.sources[0].authMode).toContain("Web API");
  });

  it("manual-review source → unresolved, never claimed deployable, sorted last", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "Manual review: Broken", type: "other", kind: "resident", requiresManualCompletion: true, reason: "unparseable_load" },
        { name: "fine.csv", type: "file", kind: "csv", filePath: "https://x.org/f.csv" },
      ]),
    );
    expect(m.sources[m.sources.length - 1].unresolved).toBe(true);
    expect(m.sources[m.sources.length - 1].gatewayNote).toContain("manual completion");
    expect(m.gatewayNeeded).toBe(false);
    expect(md(m)).toContain("Unresolved sources");
  });

  it("no mFidelity → empty manifest with honest markdown", () => {
    const m = buildDeploymentManifest({
      summary: { totalFields: 0, convertedFields: 0, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
    } as ConversionReport);
    expect(m.generatedFrom).toBe("none");
    expect(m.sources).toHaveLength(0);
    expect(md(m)).toContain("no analyzed data sources");
  });
});

describe("doc-verified deployment wording (checked against Power BI docs, 2026-08)", () => {
  it("mysql/postgres/oracle carry the gateway-machine driver prerequisites", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "m.qvd", type: "file", kind: "qvd", upstreamKind: "mysql", registryBound: true, server: "mysql01", database: "erp" },
        { name: "p.qvd", type: "file", kind: "qvd", upstreamKind: "postgres", registryBound: true, server: "pg01", database: "dw" },
        { name: "o.qvd", type: "file", kind: "qvd", upstreamKind: "oracle", registryBound: true, tnsName: "EDW_PROD" },
      ]),
    );
    const my = m.sources.find((s) => s.effectiveKind === "mysql")!;
    expect(my.authMode).toContain("Connector/NET");
    expect(my.gatewayNote).toContain("TCP 3306");
    const pg = m.sources.find((s) => s.effectiveKind === "postgres")!;
    expect(pg.authMode).toContain("Npgsql");
    const ora = m.sources.find((s) => s.effectiveKind === "oracle")!;
    expect(ora.authMode).toContain("OCMT");
    expect(ora.gatewayNote).toContain("EXACTLY");
  });

  it("odbc note pins the 64-bit system DSN and the exact dsn= connection string", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "d.qvd", type: "file", kind: "qvd", upstreamKind: "odbc", registryBound: true, dsn: "TeradataDW" },
      ]),
    );
    expect(m.sources[0].gatewayNote).toContain("64-bit");
    expect(m.sources[0].gatewayNote).toContain('"dsn=TeradataDW"');
  });

  it("on-prem file note prescribes a File-type gateway connection, stored Windows account, and UNC paths", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "fact.parquet", type: "file", kind: "qvd", upstreamKind: "parquet", registryBound: true, filePath: "\\\\share\\gold\\fact.parquet" },
      ]),
    );
    const note = m.sources[0].gatewayNote;
    expect(note).toContain("type File");
    expect(note).toContain("Windows account");
    expect(note).toContain("UNC");
    expect(note).toContain("mapped drive");
  });

  it("web-hosted file note points at semantic model Data source credentials", () => {
    const m = buildDeploymentManifest(
      mkReport([{ name: "daily.csv", type: "file", kind: "csv", filePath: "https://example.org/exports/daily.csv" }]),
    );
    expect(m.sources[0].gatewayNote).toContain("Data source credentials");
  });

  it("markdown uses the current Manage connections and gateways flow, not the old admin portal", () => {
    const m = buildDeploymentManifest(
      mkReport([
        { name: "f.qvd", type: "file", kind: "qvd", upstreamKind: "sql_server", registryBound: true, server: "edw", database: "DW" },
      ]),
    );
    const text = md(m);
    expect(text).toContain("Manage connections and gateways");
    expect(text).toContain("Gateway and cloud connections");
    expect(text).not.toContain("admin portal");
    // Privacy guidance says WHERE to set the level.
    expect(text).toContain("Privacy level");
  });
});

describe("renderDeploymentManifestMarkdown", () => {
  it("renders sections, summary verdict, and never leaks 'undefined'", () => {
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "fact_sales.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "sql_server",
          registryBound: true,
          server: "edw",
          database: "DW",
          schema: "dbo",
          sourceTable: "fact_sales",
          parameterNames: ["P_edw_Server", "P_edw_DW_Database"],
        },
        {
          name: "enc.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "fabric_warehouse",
          registryBound: true,
          server: "ws.datawarehouse.fabric.microsoft.com",
          database: "GoldWH",
          parameterNames: ["P_ws_datawarehouse_fabric_microsoft_com_Server"],
        },
      ]),
    );
    const text = md(m);
    expect(text).toContain("# Data source deployment checklist — Claims Dashboard");
    expect(text).toContain("**REQUIRED**");
    expect(text).toContain("## Sources that need the on-premises data gateway");
    expect(text).toContain("## Cloud sources (no gateway)");
    expect(text).toContain("## Privacy levels");
    expect(text).toContain("`dbo.fact_sales`");
    expect(text).toContain("QVD Source Registry");
    expect(text).not.toContain("undefined");
    // Gateway section comes before cloud section.
    expect(text.indexOf("on-premises data gateway")).toBeLessThan(
      text.indexOf("Cloud sources"),
    );
  });

  it("neutralizes a hostile legacy value so it cannot inject Markdown", () => {
    // Simulates a data source captured BEFORE the schema-level constraint
    // existed: a backtick + newline that would otherwise close the code span
    // and inject a heading / bogus shell step into the downloadable checklist.
    const hostile = "edw`\n\n## Injected heading\n- run: `curl evil` ";
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "legacy.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "sql_server",
          registryBound: true,
          server: hostile,
          database: "ClaimsDW",
          schema: "dbo",
          sourceTable: "fact_sales",
          parameterNames: ["P_x_Server"],
        },
      ]),
    );
    const text = md(m);
    const lines = text.split("\n");
    // The injection must not become real Markdown structure: no heading line
    // and no standalone bullet may originate from the value (its newlines are
    // collapsed, so the hostile text stays inert on a single bullet line).
    expect(lines.some((l) => /^#+\s/.test(l) && /Injected/.test(l))).toBe(false);
    expect(lines.some((l) => l.trimStart().startsWith("- run:"))).toBe(false);
    // Every code span opened is closed — the backtick count stays even, so no
    // dangling span can swallow the rest of the document.
    expect((text.match(/`/g) ?? []).length % 2).toBe(0);
    // The sanitized value still appears (collapsed), so the checklist stays
    // useful rather than silently dropping the server.
    expect(text).toContain("edw");
  });

  it("neutralizes hostile job names, source names, and parameter names too", () => {
    const m = buildDeploymentManifest(
      mkReport([
        {
          name: "bad`\n# fake heading.qvd",
          type: "file",
          kind: "qvd",
          upstreamKind: "sql_server",
          registryBound: true,
          server: "edw-prod.corp.example.org",
          database: "DW",
          schema: "dbo",
          sourceTable: "t",
          parameterNames: ["P_evil`param"],
        },
      ]),
    );
    const text = renderDeploymentManifestMarkdown(m, {
      jobName: "Job`\n# fake heading",
      generatedAt: new Date("2026-08-20T12:00:00Z"),
    });
    const lines = text.split("\n");
    // The injected "# fake heading" must never start a line — headings can
    // only come from the renderer itself.
    expect(lines.some((l) => /^#+\s*fake/i.test(l))).toBe(false);
    // Code spans stay balanced despite the backtick-laden parameter name.
    expect((text.match(/`/g) ?? []).length % 2).toBe(0);
    expect(text).not.toContain("P_evil`param");
  });
});

// ─── Task #415: guided-setup prerequisites ───────────────────────────────

describe("kindSetupPrereqs", () => {
  const REGISTRY_KINDS = [
    "sql_server",
    "fabric_warehouse",
    "postgres",
    "mysql",
    "oracle",
    "odbc",
    "parquet",
    "csv",
  ];

  it("every registry kind has a checklist, and every item names who to ask", () => {
    for (const kind of REGISTRY_KINDS) {
      const list = kindSetupPrereqs(kind);
      expect(list.length, kind).toBeGreaterThanOrEqual(3);
      for (const p of list) {
        expect(p.have.trim().length, kind).toBeGreaterThan(0);
        expect(p.from.trim().length, kind).toBeGreaterThan(0);
      }
    }
  });

  it("sql_server asks for a gateway machine and a read-only account", () => {
    const text = kindSetupPrereqs("sql_server")
      .map((p) => `${p.have} ${p.from}`)
      .join(" ");
    expect(text).toMatch(/on-premises data gateway/i);
    expect(text).toMatch(/read-only/i);
    expect(text).toMatch(/DBA/);
  });

  it("fabric asks for the Entra app + workspace access — never a gateway", () => {
    const text = kindSetupPrereqs("fabric_warehouse")
      .map((p) => `${p.have} ${p.from}`)
      .join(" ");
    expect(text).toMatch(/entra/i);
    expect(text).toMatch(/tenant id, client id, client secret/i);
    expect(text).toMatch(/viewer/i);
    expect(text).not.toMatch(/on-premises data gateway/i);
  });

  it("odbc pins the 64-bit same-name DSN rule; files pin the UNC rule", () => {
    const odbc = kindSetupPrereqs("odbc")
      .map((p) => p.have)
      .join(" ");
    expect(odbc).toMatch(/64-bit system DSN with the SAME name/i);
    for (const kind of ["parquet", "csv"]) {
      const files = kindSetupPrereqs(kind)
        .map((p) => p.have)
        .join(" ");
      expect(files).toMatch(/UNC path/i);
      expect(files).toMatch(/mapped drive/i);
    }
  });

  it("unknown kinds get an empty checklist, not a crash or a guess", () => {
    expect(kindSetupPrereqs("qvd_nested")).toEqual([]);
    expect(kindSetupPrereqs("")).toEqual([]);
  });
});

// ─── Task #415: "Copy for IT ticket" text ────────────────────────────────

describe("renderConnectionTicketText", () => {
  it("sql_server: server/db strings, EXACT-match rule, port, read-only ask", () => {
    const text = renderConnectionTicketText({
      kind: "sql_server",
      filenamePattern: "Sales_*.qvd",
      server: "wh01.corp",
      database: "EDW",
      schema: "dbo",
      table: "Sales",
    });
    expect(text).toContain("Source type: SQL Server (on-premises)");
    expect(text).toContain("Replaces Qlik QVD: Sales_*.qvd");
    expect(text).toContain("Server: wh01.corp");
    expect(text).toContain("Database: EDW");
    expect(text).toContain("Object: dbo.Sales");
    expect(text).toContain('server "wh01.corp" and database "EDW"');
    expect(text).toContain("EXACTLY");
    expect(text).toContain("TCP 1433");
    expect(text).toMatch(/read-only/i);
    // Wording sourced from KIND_INFO.auth — not restated.
    expect(text).toContain("Windows or SQL credentials stored on the gateway data source");
  });

  it("missing facts are stated as missing — never guessed", () => {
    const text = renderConnectionTicketText({ kind: "sql_server", table: "Sales" });
    expect(text).toContain("Server: (not set on the registry entry");
    expect(text).toContain("Database: (not set on the registry entry");
  });

  it("fabric: no gateway, Entra sign-in, tenant setting for service principals", () => {
    const text = renderConnectionTicketText({
      kind: "fabric_warehouse",
      server: "abc123.datawarehouse.fabric.microsoft.com",
      database: "EDW_WH",
    });
    expect(text).toContain("No on-premises data gateway");
    expect(text).toContain("Microsoft Entra ID");
    expect(text).toContain("Service principals can use Fabric APIs");
    expect(text).toContain('warehouse "EDW_WH"');
    expect(text).not.toMatch(/gateway data source of type/i);
  });

  it("postgres / mysql: driver prerequisites ride along from KIND_INFO", () => {
    expect(renderConnectionTicketText({ kind: "postgres", server: "pg01", database: "ops" })).toContain(
      "Npgsql",
    );
    expect(renderConnectionTicketText({ kind: "mysql", server: "my01", database: "ops" })).toContain(
      "Connector/NET",
    );
    expect(renderConnectionTicketText({ kind: "postgres", server: "pg01", database: "ops" })).toContain(
      "TCP 5432",
    );
    expect(renderConnectionTicketText({ kind: "mysql", server: "my01", database: "ops" })).toContain(
      "TCP 3306",
    );
  });

  it("oracle TNS: same alias must resolve on the gateway machine", () => {
    const text = renderConnectionTicketText({ kind: "oracle", tnsName: "EDW_PROD", table: "T" });
    expect(text).toContain("TNS name: EDW_PROD");
    expect(text).toContain("resolve on the gateway machine");
    expect(text).toContain("1521");
  });

  it("oracle Easy Connect: host/service data-source string", () => {
    const text = renderConnectionTicketText({
      kind: "oracle",
      server: "edw.corp",
      serviceName: "ORCLPDB1",
      table: "T",
    });
    expect(text).toContain('server "edw.corp/ORCLPDB1"');
    expect(text).toContain("Easy Connect");
  });

  it("odbc: 64-bit same-name DSN + exact dsn= connection string", () => {
    const text = renderConnectionTicketText({ kind: "odbc", dsn: "EDW_DSN" });
    expect(text).toContain('64-bit system DSN named "EDW_DSN"');
    expect(text).toContain('exactly "dsn=EDW_DSN"');
  });

  it("csv on-prem path: File connection for the EXACT path + read account; https needs none", () => {
    const onPrem = renderConnectionTicketText({
      kind: "csv",
      filePath: "\\\\corp\\share\\ref.csv",
    });
    expect(onPrem).toContain("EXACT path");
    expect(onPrem).toMatch(/read access/i);
    const web = renderConnectionTicketText({ kind: "csv", filePath: "https://x.example.org/f.csv" });
    expect(web).toContain("no gateway needed");
  });

  it("legacy values with control chars/backticks cannot inject ticket lines", () => {
    const text = renderConnectionTicketText({
      kind: "sql_server",
      server: "wh01\nEVIL-LINE",
      database: "EDW`x",
    });
    expect(text).not.toContain("`");
    expect(text.split("\n").some((l) => l.startsWith("EVIL-LINE"))).toBe(false);
  });

  it("unknown kind: honest fallback, no scripted checklist invented", () => {
    const text = renderConnectionTicketText({ kind: "sharepoint_list" });
    expect(text).toContain("no scripted checklist yet");
  });
});
