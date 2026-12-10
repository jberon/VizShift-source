import { describe, it, expect } from "vitest";
import {
  buildRunEvent,
  dataSourceToNamespace,
  LINEAGE_PRODUCER,
  LINEAGE_SCHEMA_URL,
} from "./facets";

describe("buildRunEvent", () => {
  const base = {
    runId: "11111111-1111-1111-1111-111111111111",
    jobNamespace: "vizshift",
    conversionJobId: "11111111-1111-1111-1111-111111111111",
    conversionJobName: "Finance/MonthlyRevenue",
    conversionReportUrl: "https://vizshift.example/jobs/11111111-1111-1111-1111-111111111111",
    status: "completed" as const,
    startedAt: "2026-05-09T12:00:00.000Z",
    completedAt: "2026-05-09T12:05:00.000Z",
    inputs: [
      {
        namespace: "qvd://share/finance",
        name: "FACT_BILLING.qvd",
        fields: [
          { name: "ACCOUNT_ID", type: "INTEGER" },
          { name: "AMOUNT", type: "DOUBLE" },
        ],
        sql: "SELECT * FROM dbo.FACT_BILLING WHERE YEAR=2026",
      },
    ],
    output: {
      namespace: "powerbi://workspace/Finance",
      name: "MonthlyRevenue.pbix",
    },
  };

  it("emits a COMPLETE event with producer/schemaURL/run id", () => {
    const e = buildRunEvent(base);
    expect(e.eventType).toBe("COMPLETE");
    expect(e.eventTime).toBe(base.completedAt);
    expect(e.producer).toBe(LINEAGE_PRODUCER);
    expect(e.schemaURL).toBe(LINEAGE_SCHEMA_URL);
    expect(e.run.runId).toBe(base.runId);
  });

  it("emits a FAIL event when status=failed", () => {
    expect(buildRunEvent({ ...base, status: "failed" }).eventType).toBe("FAIL");
  });

  it("attaches schemaFacet + sqlFacet on inputs that supply them", () => {
    const e = buildRunEvent(base);
    const i = e.inputs[0]!;
    expect(i.namespace).toBe(base.inputs[0]!.namespace);
    expect(i.name).toBe(base.inputs[0]!.name);
    const schema = i.facets!["schema"] as { fields: Array<{ name: string }> };
    expect(schema.fields.map((f) => f.name)).toEqual(["ACCOUNT_ID", "AMOUNT"]);
    const sqlFacet = i.facets!["sql"] as { query: string };
    expect(sqlFacet.query).toBe(base.inputs[0]!.sql);
  });

  it("omits schema + sql facets when not provided", () => {
    const e = buildRunEvent({
      ...base,
      inputs: [{ namespace: "qvd://share/x", name: "x.qvd" }],
    });
    expect(e.inputs[0]!.facets).toEqual({});
  });

  it("emits a documentationFacet when conversionReportUrl is set", () => {
    const e = buildRunEvent(base);
    const doc = e.job.facets!["documentation"] as { url: string };
    expect(doc.url).toBe(base.conversionReportUrl);
  });

  it("omits documentationFacet when no URL is provided", () => {
    const e = buildRunEvent({ ...base, conversionReportUrl: undefined });
    expect(e.job.facets).toEqual({});
  });

  it("emits a single output dataset", () => {
    const e = buildRunEvent(base);
    expect(e.outputs).toHaveLength(1);
    expect(e.outputs[0]!.namespace).toBe(base.output.namespace);
    expect(e.outputs[0]!.name).toBe(base.output.name);
  });

  it("includes nominalTime run facet with start/end", () => {
    const e = buildRunEvent(base);
    const nt = e.run.facets!["nominalTime"] as {
      nominalStartTime: string;
      nominalEndTime: string;
    };
    expect(nt.nominalStartTime).toBe(base.startedAt);
    expect(nt.nominalEndTime).toBe(base.completedAt);
  });
});

describe("dataSourceToNamespace", () => {
  it("maps known data-source types to OpenLineage schemes", () => {
    expect(dataSourceToNamespace("sql_server", "host1", "CRM")).toBe("sqlserver://host1/CRM");
    expect(dataSourceToNamespace("postgresql", "h", "db")).toBe("postgresql://h/db");
    expect(dataSourceToNamespace("oracle", "h", "db")).toBe("oracle://h/db");
    expect(dataSourceToNamespace("mysql", "h", "db")).toBe("mysql://h/db");
    expect(dataSourceToNamespace("qvd_file", "share", null)).toBe("qvd://share");
    expect(dataSourceToNamespace("rest_api", "api.example", null)).toBe("https://api.example");
    expect(dataSourceToNamespace("excel", null, null)).toBe("file://unknown");
    expect(dataSourceToNamespace("sharepoint", "tenant", null)).toBe("sharepoint://tenant");
    expect(dataSourceToNamespace("madeup", null, null)).toBe("other://unknown");
  });
});
