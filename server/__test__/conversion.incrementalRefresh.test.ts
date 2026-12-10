import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";

vi.mock("../db.mssql", () => ({ db: {}, pool: {} }));
vi.mock("../storage", () => ({ storage: {} }));

import { generatePBIXFile } from "../conversion";
import type { ConversionJob } from "@shared/schema";

const loadScript = `
Sales:
LOAD Id, OrderDate, Amount
SQL SELECT Id, OrderDate, Amount FROM dbo.Sales;

Events:
LOAD EventId, EventDate, Note
SQL SELECT EventId, EventDate, Note FROM dbo.Events;
`;

function makeJob(overrides: Partial<ConversionJob> = {}): ConversionJob {
  const base = {
    id: "job-irx-1",
    name: "Multi-candidate IR Test",
    status: "completed",
    sourceFileName: "test.qvd",
    conversionReport: {
      qvdMetadata: {
        tableName: "Sales",
        loadScript,
        expressions: [],
      },
      dataTypeMapping: [
        { targetField: "Id", targetType: "Int64", sourceField: "Id", sourceType: "INT" },
        { targetField: "OrderDate", targetType: "DateTime", sourceField: "OrderDate", sourceType: "DATE" },
        { targetField: "Amount", targetType: "Double", sourceField: "Amount", sourceType: "FLOAT" },
      ],
      modelExtensions: {
        incrementalRefresh: [
          { tableName: "Sales", dateColumn: "OrderDate" },
          { tableName: "Events", dateColumn: "EventDate" },
        ],
      },
      incrementalRefreshDecisions: {
        Sales: { confirmed: true, dateColumn: "OrderDate", historyYears: 5, incrementalDays: 30 },
        Events: { confirmed: true, dateColumn: "EventDate", historyYears: 7, incrementalDays: 14 },
      },
    },
  } as unknown as ConversionJob;
  return { ...base, ...overrides } as ConversionJob;
}

async function readDms(buf: Buffer): Promise<{ tables: Array<{
  name: string;
  refreshPolicy?: {
    rollingWindowPeriods: number;
    incrementalPeriods: number;
    sourceExpression: string;
  };
  partitions: Array<{ source: { expression: string | string[] } }>;
}> }> {
  const zip = await JSZip.loadAsync(buf);
  const dms = await zip.file("DataModelSchema")!.async("string");
  return JSON.parse(dms).model;
}

describe("Task #132 — generatePBIXFile end-to-end multi-candidate", () => {
  it("wraps + stamps refreshPolicy on EVERY confirmed candidate (primary + sibling)", async () => {
    const buf = await generatePBIXFile(makeJob());
    const model = await readDms(buf);
    const sales = model.tables.find((t) => t.name === "Sales")!;
    const events = model.tables.find((t) => t.name === "Events")!;
    expect(sales).toBeTruthy();
    expect(events).toBeTruthy();

    expect(sales.refreshPolicy).toMatchObject({
      rollingWindowPeriods: 5,
      incrementalPeriods: 30,
    });
    expect(events.refreshPolicy).toMatchObject({
      rollingWindowPeriods: 7,
      incrementalPeriods: 14,
    });

    const salesM = Array.isArray(sales.partitions[0].source.expression)
      ? sales.partitions[0].source.expression.join("\n")
      : sales.partitions[0].source.expression;
    const eventsM = Array.isArray(events.partitions[0].source.expression)
      ? events.partitions[0].source.expression.join("\n")
      : events.partitions[0].source.expression;

    expect(salesM).toContain('[#"OrderDate"] >= RangeStart');
    expect(salesM).toContain('[#"OrderDate"] < RangeEnd');
    expect(salesM).toContain("RangeFiltered");
    expect(eventsM).toContain('[#"EventDate"] >= RangeStart');
    expect(eventsM).toContain('[#"EventDate"] < RangeEnd');
    expect(eventsM).toContain("RangeFiltered");

    expect(sales.refreshPolicy!.sourceExpression).not.toContain("RangeFiltered");
    expect(events.refreshPolicy!.sourceExpression).not.toContain("RangeFiltered");
  });

  it("does not stamp unconfirmed candidates", async () => {
    const job = makeJob();
    const report = job.conversionReport as { incrementalRefreshDecisions: Record<string, { confirmed: boolean }> };
    report.incrementalRefreshDecisions.Events.confirmed = false;
    const buf = await generatePBIXFile(job);
    const model = await readDms(buf);
    const events = model.tables.find((t) => t.name === "Events")!;
    expect(events.refreshPolicy).toBeUndefined();
    const eventsM = Array.isArray(events.partitions[0].source.expression)
      ? events.partitions[0].source.expression.join("\n")
      : events.partitions[0].source.expression;
    expect(eventsM).not.toContain("RangeFiltered");
  });
});
