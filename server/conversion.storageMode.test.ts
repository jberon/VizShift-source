/**
 * Task #133 — golden conversion E2E: assert that confirmed storage-mode
 * decisions are stamped onto every emitted partition in the resulting
 * PBIX zip's `DataModelSchema`, and that the foldability emission
 * guardrail auto-downgrades a DirectQuery decision to `import` when
 * the partition M body is not anchored at a foldable connector.
 */
import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { generatePBIXFile } from "./conversion";

function mkJob(
  loadScript: string,
  storageModeDecisions: Record<string, { mode: "import" | "direct_query" | "dual" }>,
): unknown {
  return {
    id: "sm-job",
    name: "SmJob",
    status: "completed" as const,
    userId: "u",
    sourceFile: "x.qvf",
    sourceType: "qvf" as const,
    targetFormat: "pbix" as const,
    conversionReport: {
      qvdMetadata: { tableName: "Customers", loadScript, expressions: [] },
      dataTypeMapping: [
        {
          targetField: "CustomerID",
          targetType: "Int64",
          sourceField: "CustomerID",
          sourceType: "INTEGER",
        },
        { targetField: "Name", targetType: "Text", sourceField: "Name", sourceType: "STRING" },
      ],
      storageModeDecisions,
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    progress: 100,
    errorMessage: null,
    targetFile: null,
  };
}

async function readDms(buf: Buffer): Promise<{ model: { tables: Array<{ name: string; partitions: Array<{ mode: string; source: { expression: string | string[] } }> }> } }> {
  const zip = await JSZip.loadAsync(buf);
  return JSON.parse(await zip.file("DataModelSchema")!.async("string"));
}

const sqlServerLoad = `
LIB CONNECT TO 'OurSqlServer';
Customers:
SQL SELECT CustomerID, Name FROM dbo.Customers;
`;

const csvLoad = `
Customers:
LOAD CustomerID, Name FROM [lib://Files/customers.csv] (txt, embedded labels);
`;

describe("Task #133 — generatePBIXFile storage mode stamping", () => {
  it("stamps partition.mode = 'directQuery' for a SQL Server table when analyst chose direct_query", async () => {
    const buf = await generatePBIXFile(mkJob(sqlServerLoad, {
      Customers: { mode: "direct_query" },
    }) as Parameters<typeof generatePBIXFile>[0]);
    const dms = await readDms(buf);
    const t = dms.model.tables.find((x) => x.name === "Customers")!;
    expect(t.partitions[0].mode).toBe("directQuery");
    const m = Array.isArray(t.partitions[0].source.expression)
      ? t.partitions[0].source.expression.join("\n")
      : t.partitions[0].source.expression;
    expect(m).toContain("Sql.Database(");
  });

  it("stamps partition.mode = 'dual' when analyst chose Composite", async () => {
    const buf = await generatePBIXFile(mkJob(sqlServerLoad, {
      Customers: { mode: "dual" },
    }) as Parameters<typeof generatePBIXFile>[0]);
    const dms = await readDms(buf);
    const t = dms.model.tables.find((x) => x.name === "Customers")!;
    expect(t.partitions[0].mode).toBe("dual");
  });

  it("auto-downgrades to 'import' when the M body isn't anchored at a foldable connector (CSV)", async () => {
    const buf = await generatePBIXFile(mkJob(csvLoad, {
      Customers: { mode: "direct_query" },
    }) as Parameters<typeof generatePBIXFile>[0]);
    const dms = await readDms(buf);
    const t = dms.model.tables.find((x) => x.name === "Customers")!;
    expect(t.partitions[0].mode).toBe("import");
  });

  it("leaves partition.mode = 'import' (default) when no decision is supplied", async () => {
    const buf = await generatePBIXFile(mkJob(sqlServerLoad, {}) as Parameters<typeof generatePBIXFile>[0]);
    const dms = await readDms(buf);
    const t = dms.model.tables.find((x) => x.name === "Customers")!;
    expect(t.partitions[0].mode).toBe("import");
  });
});
