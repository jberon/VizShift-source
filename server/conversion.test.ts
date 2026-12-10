import { describe, it, expect, vi, beforeEach } from 'vitest';
import { validatePbixBuffer } from './services/pbixValidator';
import JSZip from 'jszip';
import { parseQVDFile, generatePBIXFile, analyzeLoadScriptFidelity, buildPartitionM, linkDiscoveredDataSourcesToJob, type PbixEmitDiagnostics } from './conversion';
import { createParameterRegistry } from './services/powerQueryEmitter';

vi.mock('./index', () => ({
  log: vi.fn(),
}));

describe('parseQVDFile', () => {
  it('throws honestly when no QvdTableHeader and no QVF sheets are present (never fabricates a schema)', async () => {
    // Honesty policy: an unreadable QVD/QVW must fail loudly, NOT return a
    // fabricated healthcare schema that would silently flow into DAX.
    const buffer = Buffer.from('not a valid qvd file');
    await expect(parseQVDFile(buffer)).rejects.toThrow(/Unable to parse Qlik source/i);
  });

  it('throws honestly for an empty buffer (never fabricates a schema)', async () => {
    const buffer = Buffer.from('');
    await expect(parseQVDFile(buffer)).rejects.toThrow(/Unable to parse Qlik source/i);
  });

  it('parses valid QVD XML header', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>TestTable</TableName>
  <CreatorDoc>TestCreator</CreatorDoc>
  <CreateUtcTime>2024-01-01T00:00:00Z</CreateUtcTime>
  <NoOfRecords>100</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>ID</FieldName>
      <NumberFormat><Type>INTEGER</Type></NumberFormat>
      <Offset>0</Offset>
      <Length>4</Length>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>Name</FieldName>
      <NumberFormat><Type>TEXT</Type></NumberFormat>
      <Offset>4</Offset>
      <Length>100</Length>
    </QvdFieldHeader>
  </Fields>
</QvdTableHeader>BINARYDATA`;

    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    expect(result.tableName).toBe('TestTable');
    expect(result.creator).toBe('TestCreator');
    expect(result.recordCount).toBe(100);
    expect(result.fields.length).toBe(2);
    expect(result.fields[0].name).toBe('ID');
    expect(result.fields[0].type).toBe('INTEGER');
    expect(result.fields[1].name).toBe('Name');
    expect(result.fields[1].type).toBe('TEXT');
  });

  it('parses QVD with single field (non-array)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>SingleField</TableName>
  <NoOfRecords>50</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>OnlyField</FieldName>
      <Offset>0</Offset>
      <Length>10</Length>
    </QvdFieldHeader>
  </Fields>
</QvdTableHeader>`;

    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    expect(result.tableName).toBe('SingleField');
    expect(result.fields.length).toBe(1);
    expect(result.fields[0].name).toBe('OnlyField');
    expect(result.fields[0].type).toBe('TEXT');
  });

  it('parses QVD with calculated fields (expressions)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>WithCalc</TableName>
  <NoOfRecords>10</NoOfRecords>
  <Fields></Fields>
  <CalcFields>
    <CalcField>
      <FieldName>TotalSales</FieldName>
      <Expression>Sum(Sales)</Expression>
      <Comment>Total sales measure</Comment>
    </CalcField>
  </CalcFields>
</QvdTableHeader>`;

    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    expect(result.expressions).toBeDefined();
    expect(result.expressions!.length).toBe(1);
    expect(result.expressions![0].name).toBe('TotalSales');
    expect(result.expressions![0].expression).toBe('Sum(Sales)');
    expect(result.expressions![0].description).toBe('Total sales measure');
  });

  it('handles a header with a table name but no fields gracefully (real result, empty fields)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>Minimal</TableName>
  <NoOfRecords>0</NoOfRecords>
</QvdTableHeader>`;

    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    expect(result.tableName).toBe('Minimal');
    expect(result.fields).toEqual([]);
    expect(result.fieldCount).toBe(0);
    expect(result.recordCount).toBe(0);
  });

  it('throws honestly when the QVD header marker is present but empty (missing header object)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
</QvdTableHeader>`;
    const buffer = Buffer.from(xml);
    await expect(parseQVDFile(buffer)).rejects.toThrow(/Unable to parse Qlik source/i);
  });

  it('maps QVD field types correctly', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>TypeTest</TableName>
  <NoOfRecords>0</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>F1</FieldName>
      <NumberFormat><Type>DATE</Type></NumberFormat>
      <Offset>0</Offset><Length>8</Length>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>F2</FieldName>
      <NumberFormat><Type>MONEY</Type></NumberFormat>
      <Offset>8</Offset><Length>8</Length>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>F3</FieldName>
      <NumberFormat><Type>REAL</Type></NumberFormat>
      <Offset>16</Offset><Length>8</Length>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>F4</FieldName>
      <NumberFormat><Type>TIMESTAMP</Type></NumberFormat>
      <Offset>24</Offset><Length>8</Length>
    </QvdFieldHeader>
  </Fields>
</QvdTableHeader>`;

    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    expect(result.fields[0].type).toBe('DATE');
    expect(result.fields[1].type).toBe('MONEY');
    expect(result.fields[2].type).toBe('DOUBLE');
    expect(result.fields[3].type).toBe('TIMESTAMP');
  });

  it('handles malformed header XML without fabricating a schema (honest empty result)', async () => {
    const xml = `<QvdTableHeader><broken><not closed</QvdTableHeader>`;
    const buffer = Buffer.from(xml);
    const result = await parseQVDFile(buffer);
    // Lenient XML parsing yields a truthy-but-empty header — we surface an
    // honest empty "UnknownTable" (no fields/records), NEVER a fabricated
    // healthcare schema.
    expect(result.tableName).toBe('UnknownTable');
    expect(result.fields).toEqual([]);
    expect(result.recordCount).toBe(0);
    expect(result.tableName).not.toBe('HealthcareData');
  });
});

describe('generatePBIXFile', () => {
  it('generates a valid buffer', async () => {
    const mockJob = {
      id: 'test-id',
      name: 'TestJob',
      status: 'completed' as const,
      userId: 'user-1',
      sourceFile: 'test.qvd',
      sourceType: 'qvd' as const,
      targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'TotalSales', expression: 'Sum(Sales)', description: 'Total' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'Amount', targetType: 'Double', sourceField: 'Amount', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      progress: 100,
      errorMessage: null,
      targetFile: null,
    };

    const result = await generatePBIXFile(mockJob as any);
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    const validated = await validatePbixBuffer(result);
    expect(validated.issues).toEqual([]);
    expect(validated.ok).toBe(true);
  });

  it('Task #56 — injects theme part + Content_Types Override + layout themeCollection when theme supplied', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'theme-job',
      name: 'Themed',
      status: 'completed' as const,
      sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Sales', expressions: [] },
        dataTypeMapping: [{ targetField: 'Amount', targetType: 'Double', sourceField: 'Amount', sourceType: 'REAL' }],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any, undefined, undefined, {
      theme: { name: 'ExampleHealth', json: { name: 'ExampleHealth', dataColors: ['#003B71'] } },
    });
    const zip = await JSZipMod.loadAsync(buf);
    const themePart = zip.file('Report/StaticResources/SharedResources/BaseThemes/ExampleHealth.json');
    expect(themePart).not.toBeNull();
    const themeContent = JSON.parse(await themePart!.async('string'));
    expect(themeContent.name).toBe('ExampleHealth');
    const ct = await zip.file('[Content_Types].xml')!.async('string');
    expect(ct).toContain('/Report/StaticResources/SharedResources/BaseThemes/ExampleHealth.json');
    const layoutWrap = JSON.parse(await zip.file('Report/Layout')!.async('string'));
    const layoutCfg = JSON.parse(layoutWrap.config);
    expect(layoutCfg.themeCollection?.baseTheme).toMatchObject({ name: 'ExampleHealth', type: 2 });
  });

  it('Task #56 — omits theme part + Content_Types Override when no theme supplied', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'no-theme', name: 'Plain', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: null, createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const zip = await JSZipMod.loadAsync(buf);
    const ct = await zip.file('[Content_Types].xml')!.async('string');
    expect(ct).not.toContain('BaseThemes');
    expect(zip.file(/BaseThemes/).length).toBe(0);
  });

  it('Task #57 — multi-table load script emits sibling tables + relationships block', async () => {
    const JSZipMod = (await import('jszip')).default;
    const loadScript = `
Customers:
LOAD Customer_ID, Region FROM [lib://Files/customers.csv] (txt, embedded labels);
Sales:
LOAD Customer_ID, Amount FROM [lib://Files/sales.csv] (txt, embedded labels);
`;
    const mockJob = {
      id: 'rel-job', name: 'RelJob', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Sales', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'Customer_ID', targetType: 'Int64', sourceField: 'Customer_ID', sourceType: 'INTEGER' },
          { targetField: 'Amount', targetType: 'Double', sourceField: 'Amount', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const zip = await JSZipMod.loadAsync(buf);
    const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
    const tableNames = (dms.model.tables as Array<{ name: string }>).map((t) => t.name);
    expect(tableNames).toEqual(expect.arrayContaining(['Sales', 'Customers']));
    expect(Array.isArray(dms.model.relationships)).toBe(true);
    expect(dms.model.relationships.length).toBeGreaterThan(0);
    const rel = dms.model.relationships[0];
    expect(rel.fromColumn === 'Customer_ID' || rel.toColumn === 'Customer_ID').toBe(true);
    const tables = new Set([rel.fromTable, rel.toTable]);
    expect(tables.has('Sales')).toBe(true);
    expect(tables.has('Customers')).toBe(true);
  });

  it.each([
    {
      name: 'automatic concatenation',
      script: `
        A: LOAD K FROM [lib://Files/a.csv] (txt, embedded labels);
        B: LOAD K FROM [lib://Files/b.csv] (txt, embedded labels);
      `,
      reason: 'implicit_concatenation_unmaterialized',
      sibling: false,
    },
    {
      name: 'dependency cycle',
      script: `
        A: LOAD KA RESIDENT B;
        B: LOAD KB RESIDENT A;
      `,
      reason: 'resident_dependency_cycle',
      sibling: true,
    },
  ])('emits contextual placeholder M and report evidence for an affected sibling: $name', async ({ name, script, reason, sibling: expectSibling }) => {
    const JSZipMod = (await import('jszip')).default;
    const conversionReport: any = {
      qvdMetadata: { tableName: 'A', expressions: [], loadScript: script },
      dataTypeMapping: [
        { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
      ],
    };
    const buf = await generatePBIXFile({
      id: `sibling-${name}`, name, status: 'completed', sourceType: 'qvd',
      conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
      errorMessage: null, targetFile: null,
    } as any);
    const zip = await JSZipMod.loadAsync(buf);
    const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
    const sibling = dms.model.tables.find((table: any) => table.name === 'B');
    if (expectSibling) {
      const siblingExpression = sibling.partitions[0].source.expression;
      expect(Array.isArray(siblingExpression) ? siblingExpression.join('\n') : siblingExpression).toContain(reason);
    } else {
      expect(sibling).toBeUndefined();
    }
    expect(conversionReport.mFidelity.tables).toEqual(expect.arrayContaining([
      expect.objectContaining({ tableName: 'B', fidelity: 'placeholder' }),
    ]));
    expect(conversionReport.mFidelity.tables.find((table: any) => table.tableName === 'B').reason)
      .toContain(reason);
  });

  it('materializes explicit concatenation on its target without an inferred incoming sibling', async () => {
    const previous = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'on';
    try {
      const JSZipMod = (await import('jszip')).default;
      const loadScript = `
        A: LOAD K FROM [lib://Files/a.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD V FROM [lib://Files/archive.csv] (txt, embedded labels);
      `;
      const buf = await generatePBIXFile({
        id: 'explicit-target', name: 'ExplicitTarget', status: 'completed', sourceType: 'qvd',
        conversionReport: {
          qvdMetadata: { tableName: 'A', expressions: [], loadScript },
          dataTypeMapping: [
            { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
            { targetField: 'V', targetType: 'Text', sourceField: 'V', sourceType: 'TEXT' },
          ],
        },
        createdAt: new Date(), updatedAt: new Date(), progress: 100,
        errorMessage: null, targetFile: null,
      } as any);
      const zip = await JSZipMod.loadAsync(buf);
      const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
      expect(dms.model.tables.map((table: any) => table.name)).toEqual(['A']);
      const expression = dms.model.tables[0].partitions[0].source.expression;
      const text = Array.isArray(expression) ? expression.join('\n') : expression;
      expect(text).toContain('Table.Combine({TargetRows, IncomingRows})');
      expect(text).not.toContain('Record.Field(#shared, "A")');
    } finally {
      if (previous === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = previous;
    }
  });

  it('merges generator fidelity monotonically and preserves prior enrichment', async () => {
    const loadScript = `A: SQL SELECT K FROM dbo.A;`;
    const conversionReport: any = {
      qvdMetadata: { tableName: 'A', expressions: [], loadScript },
      dataTypeMapping: [
        { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
      ],
      mFidelity: {
        tables: [{
          tableName: 'A',
          fidelity: 'placeholder',
          sourceKind: 'sql_server',
          reason: 'prior_review_evidence',
          provenance: 'standalone_upload',
          guidance: { kind: 'produced_by_app', producerApp: 'Source App' },
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 1, manualReview: 0 },
        requiresManualReview: true,
      },
    };
    await generatePBIXFile({
      id: 'monotonic-fidelity', name: 'Monotonic', status: 'completed', sourceType: 'qvd',
      conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
      errorMessage: null, targetFile: null,
    } as any);
    expect(conversionReport.mFidelity.tables[0]).toMatchObject({
      fidelity: 'placeholder',
      reason: expect.stringContaining('prior_review_evidence'),
      provenance: 'standalone_upload',
      guidance: { kind: 'produced_by_app', producerApp: 'Source App' },
    });
    expect(conversionReport.mFidelity.requiresManualReview).toBe(true);
  });

  it('real generation records missing primary partition binding without hiding valid siblings', async () => {
    const loadScript = `Actual: SQL SELECT K FROM dbo.Actual;`;
    const conversionReport: any = {
      qvdMetadata: { tableName: 'Missing', expressions: [], loadScript },
      dataTypeMapping: [
        { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
      ],
    };
    await generatePBIXFile({
      id: 'missing-primary', name: 'MissingPrimary', status: 'completed', sourceType: 'qvd',
      conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
      errorMessage: null, targetFile: null,
    } as any);
    expect(conversionReport.mFidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'partition_binding_missing', tableName: 'Missing' }),
    ]));
    expect(conversionReport.mFidelity.requiresManualReview).toBe(true);
  });

  it.each([
    {
      name: 'direct prior-state read',
      script: `
        A: LOAD K FROM [lib://Files/a.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD K RESIDENT A;
      `,
      reason: 'concat_prior_state_dependency_unsupported',
    },
    {
      name: 'indirect embedded cycle',
      script: `
        A: LOAD KA FROM [lib://Files/a.csv] (txt, embedded labels);
        B: NOCONCATENATE LOAD KB RESIDENT A;
        CONCATENATE (A) LOAD KC RESIDENT B;
      `,
      reason: 'effective_partition_dependency_cycle',
    },
    {
      name: 'long embedded cycle',
      script: `
        A: LOAD KA FROM [lib://Files/a.csv] (txt, embedded labels);
        B: NOCONCATENATE LOAD KB RESIDENT A;
        C: NOCONCATENATE LOAD KC RESIDENT B;
        CONCATENATE (A) LOAD KD RESIDENT C;
      `,
      reason: 'effective_partition_dependency_cycle',
    },
  ])('fails closed in the real target partition for $name', async ({ name, script, reason }) => {
    const previous = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'on';
    try {
      const JSZipMod = (await import('jszip')).default;
      const conversionReport: any = {
        qvdMetadata: { tableName: 'A', expressions: [], loadScript: script },
        dataTypeMapping: [
          { targetField: 'KA', targetType: 'Text', sourceField: 'KA', sourceType: 'TEXT' },
        ],
      };
      const buf = await generatePBIXFile({
        id: `effective-cycle-${name}`, name, status: 'completed', sourceType: 'qvd',
        conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
        errorMessage: null, targetFile: null,
      } as any);
      const zip = await JSZipMod.loadAsync(buf);
      const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
      const target = dms.model.tables.find((table: any) => table.name === 'A');
      const expression = target.partitions[0].source.expression;
      const text = Array.isArray(expression) ? expression.join('\n') : expression;
      expect(text).toContain(reason);
      expect(text).not.toContain('Record.Field(#shared');
      expect(conversionReport.mFidelity.tables.find((table: any) => table.tableName === 'A'))
        .toEqual(expect.objectContaining({ fidelity: 'placeholder', reason }));
      expect(conversionReport.mFidelity.requiresManualReview).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = previous;
    }
  });

  it('materializes a safe independent RESIDENT dependency into the target partition', async () => {
    const previous = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'on';
    try {
      const JSZipMod = (await import('jszip')).default;
      const loadScript = `
        B: LOAD KB FROM [lib://Files/b.csv] (txt, embedded labels);
        A: NOCONCATENATE LOAD KA FROM [lib://Files/a.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD KC RESIDENT B;
      `;
      const conversionReport: any = {
        qvdMetadata: { tableName: 'A', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'KA', targetType: 'Text', sourceField: 'KA', sourceType: 'TEXT' },
        ],
      };
      const buf = await generatePBIXFile({
        id: 'safe-effective-dependency', name: 'SafeEffective', status: 'completed', sourceType: 'qvd',
        conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
        errorMessage: null, targetFile: null,
      } as any);
      const zip = await JSZipMod.loadAsync(buf);
      const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
      const expression = dms.model.tables.find((table: any) => table.name === 'A')
        .partitions[0].source.expression;
      const text = Array.isArray(expression) ? expression.join('\n') : expression;
      expect(text).toContain('Table.Combine({TargetRows, IncomingRows})');
      expect(text).toContain('Record.Field(#shared, "B")');
      expect(conversionReport.mFidelity.tables.find((table: any) => table.tableName === 'A').fidelity)
        .toBe('real');
    } finally {
      if (previous === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = previous;
    }
  });

  it('emits collision-safe full-path file parameters through real PBIX TOM partitions', async () => {
    const previous = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'on';
    const generate = async (loadScript: string, id: string) => {
      const conversionReport: any = {
        qvdMetadata: { tableName: 'A', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
        ],
      };
      const buf = await generatePBIXFile({
        id, name: id, status: 'completed', sourceType: 'qvd', conversionReport,
        createdAt: new Date(), updatedAt: new Date(), progress: 100,
        errorMessage: null, targetFile: null,
      } as any);
      return JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    };
    try {
      const distinct = await generate(`
        A: LOAD K FROM [lib://Data/first.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
      `, 'distinct-same-folder-files');
      const distinctParams = distinct.model.expressions.filter((item: any) =>
        item.name.endsWith('_FilePath')
      );
      expect(distinctParams).toHaveLength(2);
      expect(distinctParams.map((item: any) => item.expression).join('\n'))
        .toContain('lib://Data/first.csv');
      expect(distinctParams.map((item: any) => item.expression).join('\n'))
        .toContain('lib://Data/later.csv');
      const distinctM = distinct.model.tables.find((table: any) => table.name === 'A')
        .partitions[0].source.expression;
      const distinctText = Array.isArray(distinctM) ? distinctM.join('\n') : distinctM;
      for (const parameter of distinctParams) {
        expect((distinctText.match(new RegExp(`\\b${parameter.name}\\b`, 'g')) ?? [])).toHaveLength(1);
      }

      const reused = await generate(`
        A: LOAD K FROM [lib://Data/first.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD K FROM [lib://Data/first.csv] (txt, embedded labels);
      `, 'reused-identical-file');
      const reusedParams = reused.model.expressions.filter((item: any) =>
        item.name.endsWith('_FilePath')
      );
      expect(reusedParams).toHaveLength(1);
      const reusedM = reused.model.tables.find((table: any) => table.name === 'A')
        .partitions[0].source.expression;
      expect(((Array.isArray(reusedM) ? reusedM.join('\n') : reusedM)
        .match(new RegExp(`\\b${reusedParams[0].name}\\b`, 'g')) ?? [])).toHaveLength(2);

      const collision = await generate(`
        A: LOAD K FROM [lib://Data/a-b.csv] (txt, embedded labels);
        CONCATENATE (A) LOAD K FROM [lib://Data/a_b.csv] (txt, embedded labels);
      `, 'sanitized-file-collision');
      const collisionParams = collision.model.expressions.filter((item: any) =>
        item.name.endsWith('_FilePath')
      );
      expect(collisionParams).toHaveLength(2);
      expect(new Set(collisionParams.map((item: any) => item.name)).size).toBe(2);
      expect(new Set(collisionParams.map((item: any) => item.expression)).size).toBe(2);
    } finally {
      if (previous === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = previous;
    }
  });

  it('persists snapshot-change evidence and drives fidelity-only triage review', async () => {
    const previous = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'on';
    try {
      const loadScript = `
        A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
        B: NOCONCATENATE LOAD K AS BK RESIDENT A;
        CONCATENATE (A) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
      `;
      const conversionReport: any = {
        qvdMetadata: { tableName: 'A', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'TEXT' },
        ],
      };
      const buf = await generatePBIXFile({
        id: 'snapshot-changed', name: 'SnapshotChanged', status: 'completed', sourceType: 'qvd',
        conversionReport, createdAt: new Date(), updatedAt: new Date(), progress: 100,
        errorMessage: null, targetFile: null,
      } as any);
      const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
      const bM = dms.model.tables.find((table: any) => table.name === 'B')
        .partitions[0].source.expression;
      const bText = Array.isArray(bM) ? bM.join('\n') : bM;
      expect(bText).toContain('resident_snapshot_changed_after_read');
      expect(bText).not.toContain('Record.Field(#shared');
      expect(conversionReport.mFidelity.tables.find((table: any) => table.tableName === 'B'))
        .toEqual(expect.objectContaining({
          fidelity: 'placeholder',
          reason: 'resident_snapshot_changed_after_read',
        }));
      expect(conversionReport.mFidelity.requiresManualReview).toBe(true);
      const { triageJob } = await import('./services/conversionTriage');
      expect(triageJob({
        status: 'completed',
        conversionReport: { mFidelity: conversionReport.mFidelity },
      }).verdict).toBe('needs_review');
    } finally {
      if (previous === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = previous;
    }
  });

  it('preserves exact Unicode relationship endpoints and never normalizes source identity', async () => {
    const JSZipMod = (await import('jszip')).default;
    const makeJob = (loadScript: string) => ({
      id: 'unicode-rel-job', name: 'UnicodeRel', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'B', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'Ｋ', targetType: 'Int64', sourceField: 'Ｋ', sourceType: 'INTEGER' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    });

    const distinctZip = await JSZipMod.loadAsync(await generatePBIXFile(makeJob(`
      A: LOAD [Ｋ], AOnly FROM a.qvd;
      B: LOAD K, BOnly FROM b.qvd;
    `) as any));
    const distinctModel = JSON.parse(await distinctZip.file('DataModelSchema')!.async('string'));
    expect(distinctModel.model.relationships ?? []).toEqual([]);

    const exactZip = await JSZipMod.loadAsync(await generatePBIXFile(makeJob(`
      A: LOAD [Ｋ], AOnly FROM a.qvd;
      B: LOAD [Ｋ], BOnly FROM b.qvd;
    `) as any));
    const exactModel = JSON.parse(await exactZip.file('DataModelSchema')!.async('string'));
    expect(exactModel.model.relationships).toEqual([
      expect.objectContaining({ fromColumn: "Ｋ", toColumn: "Ｋ" }),
    ]);
  });

  it('Task #190 — materializes a marked Date table + relationship + RankingMeasure for phantom-reference patterns', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'timeintel-job', name: 'TimeIntel', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'YTDSales', expression: 'Sum({<YTDFlag={1}>} Sales)', description: 'YTD' },
            { name: 'TopCustomers', expression: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)', description: 'Top 10' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'OrderDate', targetType: 'DateTime', sourceField: 'OrderDate', sourceType: 'DATE' },
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));

    // (1) A real marked Date table is present, dataCategory "Time", column "Date".
    const dateTable = (dms.model.tables as Array<{
      name: string;
      dataCategory?: string;
      columns?: Array<{ name: string; type?: string; expression?: string; sortByColumn?: string }>;
      partitions?: Array<{ source?: { expression?: string } }>;
    }>).find((t) => t.name === 'DateTable');
    expect(dateTable).toBeDefined();
    expect(dateTable!.dataCategory).toBe('Time');
    const dateCols = dateTable!.columns ?? [];
    expect(dateCols.some((c) => c.name === 'Date')).toBe(true);

    // Task #196: full calendar hierarchy (Year / Quarter / Month / Month Name)
    // so slicers + drill-downs work out of the box, with Month Name sorted by
    // the Month number (Jan…Dec, not alphabetical).
    for (const name of ['Year', 'Quarter', 'Month', 'Month Name']) {
      expect(dateCols.some((c) => c.name === name)).toBe(true);
    }
    const monthName = dateCols.find((c) => c.name === 'Month Name');
    expect(monthName!.sortByColumn).toBe('Month');
    expect(monthName!.type).toBe('calculated');

    // Task #196: calendar range derived from the fact's real min/max date at
    // refresh (references the fact query, `try`-guarded fallback to fixed years).
    const dateM = dateTable!.partitions?.[0]?.source?.expression ?? '';
    expect(dateM).toContain('#"Sales"');
    expect(dateM).toContain('OrderDate');
    expect(dateM).toContain('otherwise');

    // (2) A manyToOne relationship from the fact date column to DateTable[Date].
    const dateRel = (dms.model.relationships as Array<{ fromTable: string; fromColumn: string; toTable: string; toColumn: string }>)
      .find((r) => r.toTable === 'DateTable' && r.toColumn === 'Date');
    expect(dateRel).toBeDefined();
    expect(dateRel!.fromColumn).toBe('OrderDate');

    // (3) A RankingMeasure = SUM(<ranked field>) on the fact table.
    const measures = (dms.model.tables[0].measures ?? []) as Array<{ name: string; expression: string }>;
    const ranking = measures.find((m) => m.name === 'RankingMeasure');
    expect(ranking).toBeDefined();
    expect(ranking!.expression).toContain('SUM');

    // Round-trips cleanly (no count drift / broken parts).
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
  });

  it('Task #245 — the emitter is the AUTHORITY for the time-intel advisory: when it materializes a fixed-window Date table it fills the diagnostics sink (needsReview, exact fact/column/window)', async () => {
    // Regression for the reviewer's blocking finding: the marked Date table's
    // refresh-time fixed-window fallback advisory MUST be produced by the
    // emitter (which sees every emitted measure, including visual-translator
    // ones) — NOT re-derived by the worker from the Qlik-expression
    // translations, which would miss measures the emitter adds and let a
    // fixed-window Date table ship with no report advisory. Note the input
    // Qlik expression contains no `DateTable` literal; the reference only
    // exists in the *emitted* DAX, which is exactly what the emitter scans.
    const mockJob = {
      id: 'timeintel-diag-job', name: 'TimeIntelDiag', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'YTDSales', expression: 'Sum({<YTDFlag={1}>} Sales)', description: 'YTD' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'OrderDate', targetType: 'DateTime', sourceField: 'OrderDate', sourceType: 'DATE' },
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const diagnostics: PbixEmitDiagnostics = {};
    await generatePBIXFile(mockJob as any, undefined, undefined, undefined, undefined, diagnostics);

    expect(diagnostics.timeIntelligence).toBeDefined();
    const ti = diagnostics.timeIntelligence!;
    expect(ti.needsReview).toBe(true);
    expect(ti.rangeDerivation).toBe('fact_min_max_with_fixed_fallback');
    expect(ti.dateTable.name).toBe('DateTable');
    expect(ti.dateTable.factTable).toBe('Sales');
    expect(ti.dateTable.dateColumn).toBe('OrderDate');
    // The fixed window is the single-sourced 2010–2035 constant, not a literal.
    expect(ti.dateTable.fixedWindow).toEqual({ startYear: 2010, endYear: 2035 });
    // The warning is human-visible and names the exact fact + column at risk.
    expect(ti.warnings).toHaveLength(1);
    expect(ti.warnings[0]).toContain('Sales');
    expect(ti.warnings[0]).toContain('OrderDate');
  });

  it('Task #245 — no Date table materialized ⇒ diagnostics.timeIntelligence stays undefined (nothing to warn about)', async () => {
    // A single-table job with no fact date column and no time-intel measure
    // never materializes a Date table, so there is no fixed-window fallback to
    // warn about — the emitter must leave the sink empty (silent by design).
    const mockJob = {
      id: 'no-timeintel-job', name: 'NoTimeIntel', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'TotalSales', expression: 'Sum(Sales)', description: 'Grand total' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
          { targetField: 'Region', targetType: 'String', sourceField: 'Region', sourceType: 'TEXT' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const diagnostics: PbixEmitDiagnostics = {};
    const buf = await generatePBIXFile(mockJob as any, undefined, undefined, undefined, undefined, diagnostics);

    // Sanity: no Date table was emitted…
    const JSZipMod = (await import('jszip')).default;
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const tableNames = (dms.model.tables as Array<{ name: string }>).map((t) => t.name);
    expect(tableNames).not.toContain('DateTable');
    // …so the advisory sink stays empty.
    expect(diagnostics.timeIntelligence).toBeUndefined();
  });

  it('Task #200/#235 — renamed date column ⇒ Date table M tries BOTH candidate column names (target first, then source)', async () => {
    // When a load script aliases the date column (source `DTE` → target
    // `OrderDate`), sourceField ≠ targetField. The Date table's calendar range
    // is derived at refresh by referencing the fact query's date column from its
    // POWER QUERY OUTPUT — whose name is load-path dependent (Task #235): a QVD /
    // placeholder fact (`legacyTableFromRows`) emits the TARGET name and a `LOAD
    // ... AS <target>` emits the alias, while an un-aliased LOAD keeps the SOURCE
    // name. The M therefore tries BOTH candidates (target `OrderDate` first, then
    // source `DTE`) before the fixed 2010–2035 fallback, so the real-range
    // derivation resolves on any load path. The chain is still `try`-guarded, so
    // if neither name resolves it falls back to the fixed window (never breaks
    // refresh). Prove the emitted M references both names, target before source.
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'renamed-date-job', name: 'RenamedDate', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'YTDSales', expression: 'Sum({<YTDFlag={1}>} Sales)', description: 'YTD' },
          ],
        },
        // The load script aliased the date column: source `DTE` → target
        // `OrderDate`, so sourceField ≠ targetField for the date column. The
        // TOM layer renames the fact query's `DTE` column to `OrderDate`
        // (column `name` = targetField, `sourceColumn` = sourceField), so the
        // fact query's output still exposes `DTE` — which is exactly the name
        // the Date table's refresh-time range derivation must reference.
        dataTypeMapping: [
          { targetField: 'OrderDate', targetType: 'DateTime', sourceField: 'DTE', sourceType: 'DATE' },
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));

    const dateTable = (dms.model.tables as Array<{
      name: string;
      partitions?: Array<{ source?: { expression?: string } }>;
    }>).find((t) => t.name === 'DateTable');
    expect(dateTable).toBeDefined();

    const dateM = dateTable!.partitions?.[0]?.source?.expression ?? '';
    // References the fact query and derives the range at refresh (`try ... otherwise`).
    expect(dateM).toContain('#"Sales"');
    expect(dateM).toContain('otherwise');
    // Tries BOTH candidate column names in Table.Column(...): the TOM-renamed
    // target (`OrderDate`) first, then the source (`DTE`), before the fixed
    // fallback — so the range resolves whichever name the fact query outputs.
    expect(dateM).toContain('"OrderDate"');
    expect(dateM).toContain('"DTE"');
    expect(dateM.indexOf('"OrderDate"')).toBeLessThan(dateM.indexOf('"DTE"'));

    // The relationship, however, binds to the TOM/target column name on the fact side.
    const dateRel = (dms.model.relationships as Array<{ fromColumn: string; toTable: string; toColumn: string }>)
      .find((r) => r.toTable === 'DateTable' && r.toColumn === 'Date');
    expect(dateRel).toBeDefined();
    expect(dateRel!.fromColumn).toBe('OrderDate');

    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
  });

  it('Task #195 — RankingMeasure reproduces the detected aggregation (Rank(Avg(f)) ⇒ AVERAGE)', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'rank-avg-job', name: 'RankAvg', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'TopCustomers', expression: 'Sum({<Customer={"=Rank(Avg(Margin))<=10"}>} Sales)', description: 'Top 10 by avg margin' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
          { targetField: 'Margin', targetType: 'Double', sourceField: 'Margin', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const measures = (dms.model.tables[0].measures ?? []) as Array<{ name: string; expression: string }>;
    const ranking = measures.find((m) => m.name === 'RankingMeasure');
    expect(ranking).toBeDefined();
    expect(ranking!.expression).toBe("AVERAGE('Sales'[Margin])");
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
  });

  it('Task #195 — divergent ranking aggregations ⇒ NO RankingMeasure (phantom stays honest)', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'rank-divergent-job', name: 'RankDivergent', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'TopByAvg', expression: 'Sum({<Customer={"=Rank(Avg(Sales))<=10"}>} Sales)', description: 'Top by avg' },
            { name: 'TopBySum', expression: 'Sum({<Region={"=Rank(Sum(Sales))<=5"}>} Sales)', description: 'Top by sum' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const measures = (dms.model.tables[0].measures ?? []) as Array<{ name: string }>;
    expect(measures.some((m) => m.name === 'RankingMeasure')).toBe(false);
  });

  it('Task #190 — no fact date column ⇒ NO Date table materialized (phantom stays honest)', async () => {
    const JSZipMod = (await import('jszip')).default;
    const mockJob = {
      id: 'no-date-job', name: 'NoDate', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'YTDSales', expression: 'Sum({<YTDFlag={1}>} Sales)', description: 'YTD' },
          ],
        },
        dataTypeMapping: [
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const tableNames = (dms.model.tables as Array<{ name: string }>).map((t) => t.name);
    expect(tableNames).not.toContain('DateTable');
  });

  it('Task #239 — unregistered QVD load (no registry match) ⇒ valid PBIX with a placeholder partition, not a hard failure', async () => {
    const JSZipMod = (await import('jszip')).default;
    // A QVD LOAD with no matching QVD-source-registry entry falls through to the
    // unregistered-QVD placeholder, whose M documents its provenance in a leading
    // `//` comment before the `let … in` shell. That comment head must NOT trip
    // pbixValidator's legal-M-head check (PARTITION_M_MALFORMED) under the default
    // fail-closed enforce mode — QVD is a first-class input, so a missing registry
    // mapping must degrade to a flagged low-confidence output, never throw.
    const loadScript = `
Sales:
LOAD OrderId, Amount FROM [lib://QVDs/sales.qvd] (qvd);
`;
    const mockJob = {
      id: 'unregistered-qvd-job', name: 'UnregisteredQVD', status: 'completed' as const, sourceType: 'qvd' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Sales', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'OrderId', targetType: 'Int64', sourceField: 'OrderId', sourceType: 'INTEGER' },
          { targetField: 'Amount', targetType: 'Double', sourceField: 'Amount', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    // Must not throw under the default (fail-closed) enforce mode.
    const buf = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
    expect(validated.issues.some((i) => i.code === 'PARTITION_M_MALFORMED')).toBe(false);

    // The Sales partition should carry the unregistered-QVD placeholder M whose
    // head is a leading comment — proving the validator accepts the legal-M
    // comment head rather than us having stripped the provenance comment.
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const sales = (dms.model.tables as Array<{ name: string; partitions?: Array<{ source?: { expression?: string | string[] } }> }>)
      .find((t) => t.name === 'Sales');
    expect(sales).toBeDefined();
    const rawExpr = sales!.partitions?.[0]?.source?.expression;
    const exprText = Array.isArray(rawExpr) ? rawExpr.join('\n') : (rawExpr ?? '');
    expect(exprText.trimStart().startsWith('//')).toBe(true);
    expect(exprText).toMatch(/QVD source/i);
  });

  it('Task #240 — unrecognized non-QVD connector (unparseable source) ⇒ valid PBIX with a generic placeholder partition, not a hard failure', async () => {
    const JSZipMod = (await import('jszip')).default;
    // A LOAD whose FROM points at a source with no inferable connector (here an
    // unrecognized `.zzz` extension) classifies as source.kind "unknown" and
    // degrades to the *generic* `emitPlaceholder` M — a `// TODO(analyst): real
    // Power Query connector could not be inferred (...)` comment head before the
    // `let … in` shell. That comment head must NOT trip pbixValidator's
    // legal-M-head check (PARTITION_M_MALFORMED) under the default fail-closed
    // enforce mode: an unreadable data source must degrade to a flagged
    // placeholder for the whole table rather than failing the whole conversion.
    const loadScript = `
Widgets:
LOAD Id, Name FROM [lib://Files/inventory.zzz];
`;
    const mockJob = {
      id: 'unknown-connector-job', name: 'UnknownConnector', status: 'completed' as const, sourceType: 'qvf' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Widgets', expressions: [], loadScript },
        dataTypeMapping: [
          { targetField: 'Id', targetType: 'Int64', sourceField: 'Id', sourceType: 'INTEGER' },
          { targetField: 'Name', targetType: 'Text', sourceField: 'Name', sourceType: 'TEXT' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    // Must not throw under the default (fail-closed) enforce mode.
    const buf = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
    expect(validated.issues.some((i) => i.code === 'PARTITION_M_MALFORMED')).toBe(false);

    // The Widgets partition carries the generic-fallback placeholder M whose head
    // is the `// TODO(analyst): ...` provenance comment — proving the validator
    // accepts the legal-M comment head for the non-QVD path too.
    const dms = JSON.parse(await (await JSZipMod.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const widgets = (dms.model.tables as Array<{ name: string; partitions?: Array<{ source?: { expression?: string | string[] } }> }>)
      .find((t) => t.name === 'Widgets');
    expect(widgets).toBeDefined();
    const rawExpr = widgets!.partitions?.[0]?.source?.expression;
    const exprText = Array.isArray(rawExpr) ? rawExpr.join('\n') : (rawExpr ?? '');
    expect(exprText.trimStart().startsWith('//')).toBe(true);
    expect(exprText).toMatch(/TODO\(analyst\): real Power Query connector could not be inferred/i);

    // And the static-analysis fidelity report agrees it's a placeholder table.
    const fidelity = analyzeLoadScriptFidelity(loadScript);
    expect(fidelity.tables.find((t) => t.tableName === 'Widgets')?.fidelity).toBe('placeholder');
  });

  it('generates PBIX with empty conversion report', async () => {
    const mockJob = {
      id: 'test-id',
      name: 'EmptyJob',
      status: 'completed' as const,
      userId: 'user-1',
      sourceFile: 'test.qvd',
      sourceType: 'qvd' as const,
      targetFormat: 'pbix' as const,
      conversionReport: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      progress: 100,
      errorMessage: null,
      targetFile: null,
    };

    const result = await generatePBIXFile(mockJob as any);
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    const validated = await validatePbixBuffer(result);
    expect(validated.ok).toBe(true);
  });

  it('emits real Sql.Database M + Parameters when loadScript is supplied (Task #13)', async () => {
    const loadScript = `
      LIB CONNECT TO 'OurSqlServer';
      Customers:
      SQL SELECT CustomerID, Name FROM dbo.Customers;
    `;
    const mockJob = {
      id: 'task13-sql', name: 'SqlSrv', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Customers', loadScript, expressions: [] },
        dataTypeMapping: [
          { targetField: 'CustomerID', targetType: 'Int64', sourceField: 'CustomerID', sourceType: 'INTEGER' },
          { targetField: 'Name', targetType: 'Text', sourceField: 'Name', sourceType: 'STRING' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const partitionM = dms.model.tables[0].partitions[0].source.expression as string;
    expect(partitionM).toContain('Sql.Database(');
    expect(partitionM).toContain('Item="Customers"');
    expect(partitionM).not.toContain('Table.FromRows');
    expect(dms.model.expressions).toBeDefined();
    const paramNames = (dms.model.expressions as Array<{ name: string }>).map((p) => p.name);
    expect(paramNames).toContain('P_OurSqlServer_Server');
    expect(paramNames).toContain('P_OurSqlServer_Database');
  });

  it('emits exact Unicode SQL navigation for every supported qualified source shape', async () => {
    const expected = ['FROMé', 'FROM𐐀', 'FROḾ', 'éFROM', 'éFROM', 'é.FROM', 'x]y'];
    const sourceForms = [
      'dbo.FROMé', 'dbo.FROM𐐀', 'dbo.FROḾ', 'dbo.éFROM', 'dbo.[éFROM]',
      'dbo.[é.FROM]', 'dbo.[x]]y]',
    ];
    sourceForms.forEach((source, index) => {
      const fidelity = analyzeLoadScriptFidelity(`T${index}: SQL SELECT K${index} FROM ${source};`);
      expect(fidelity.parserDiagnostics ?? [], source).toEqual([]);
      expect(fidelity.requiresManualReview ?? false, source).toBe(false);
      expect(fidelity.dataSources[0], source).toMatchObject({
        schema: 'dbo',
        sourceTable: expected[index],
      });
    });

    for (let index = 0; index < expected.length; index++) {
      const oneScript = `T${index}: SQL SELECT K${index} FROM ${sourceForms[index]};`;
      const job = {
        id: `unicode-sql-source-${index}`, name: 'UnicodeSql', status: 'completed' as const, userId: 'u',
        sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
        conversionReport: {
          qvdMetadata: { tableName: `T${index}`, loadScript: oneScript, expressions: [] },
          dataTypeMapping: [{
            targetField: `K${index}`, targetType: 'Text', sourceField: `K${index}`, sourceType: 'STRING',
          }],
        },
        createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
      };
      const buf = await generatePBIXFile(job as any);
      const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
      const table = dms.model.tables.find((candidate: any) => candidate.name === `T${index}`);
      const rawExpression = table.partitions[0].source.expression as string | string[];
      const expression = Array.isArray(rawExpression) ? rawExpression.join('\n') : rawExpression;
      expect(expression).toContain('Schema="dbo"');
      expect(expression).toContain(`Item="${expected[index]}"`);
      expect(expression).not.toContain(`Item="T${index}"`);
    }
  });

  it('fails closed instead of substituting a label for an unresolved SQL source', async () => {
    const fidelity = analyzeLoadScriptFidelity('DifferentLabel: SQL SELECT K FROM dbo..éFROM;');
    expect(fidelity.tables[0]).toMatchObject({
      tableName: 'DifferentLabel',
      fidelity: 'manual_review',
    });
    expect(fidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'sql_source_identifier_unsupported' }),
    ]));
    expect(fidelity.dataSources.some((source) => source.sourceTable === 'DifferentLabel')).toBe(false);
    expect(fidelity.requiresManualReview).toBe(true);

    const job = {
      id: 'unresolved-unicode-sql', name: 'UnresolvedSql', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'DifferentLabel',
          loadScript: 'DifferentLabel: SQL SELECT K FROM dbo..éFROM;',
          expressions: [],
        },
        dataTypeMapping: [{ targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'STRING' }],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(job as any);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const rawExpression = dms.model.tables[0].partitions[0].source.expression as string | string[];
    const expression = Array.isArray(rawExpression) ? rawExpression.join('\n') : rawExpression;
    expect(expression).not.toContain('Item="DifferentLabel"');
    expect(expression).toContain('#table');
  });

  it('selects partition statements by exact Qlik table identity only', async () => {
    const fields = [{ targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'STRING' }];
    const rejectedUpper = `
      a: SQL SELECT K FROM dbo.LowerSource;
      A: SQL SELECT K FROM dbo.[];
    `;
    const rejected = buildPartitionM('A', fields, rejectedUpper, createParameterRegistry());
    expect(rejected.fidelity).not.toBe('real');
    expect(rejected.m).not.toContain('Item="LowerSource"');
    const rejectedFidelity = analyzeLoadScriptFidelity(rejectedUpper);
    expect(rejectedFidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'sql_source_identifier_unsupported', tableName: 'A' }),
    ]));
    expect(rejectedFidelity.tables.find((table) => table.tableName === 'A')?.fidelity)
      .toBe('manual_review');
    expect(rejectedFidelity.dataSources.some((source) => source.sourceTable === 'A')).toBe(false);

    const validDistinct = `
      a: SQL SELECT K, LowerOnly FROM dbo.LowerSource;
      A: SQL SELECT K, UpperOnly FROM dbo.UpperSource;
    `;
    const lower = buildPartitionM('a', fields, validDistinct, createParameterRegistry());
    const upper = buildPartitionM('A', fields, validDistinct, createParameterRegistry());
    expect(lower.m).toContain('Item="LowerSource"');
    expect(lower.m).not.toContain('Item="UpperSource"');
    expect(upper.m).toContain('Item="UpperSource"');
    expect(upper.m).not.toContain('Item="LowerSource"');

    const absent = buildPartitionM('Missing', fields, validDistinct, createParameterRegistry());
    expect(absent.fidelity).toBe('placeholder');
    expect(absent.m).not.toContain('LowerSource');
    expect(absent.m).not.toContain('UpperSource');

    const job = {
      id: 'exact-case-partition', name: 'ExactCase', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'A', loadScript: rejectedUpper, expressions: [] },
        dataTypeMapping: fields,
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(job as any);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const tableA = dms.model.tables.find((table: any) => table.name === 'A');
    const rawExpression = tableA.partitions[0].source.expression as string | string[];
    const expression = Array.isArray(rawExpression) ? rawExpression.join('\n') : rawExpression;
    expect(expression).not.toContain('LowerSource');
    expect(expression).not.toContain('Item="A"');
    expect(expression).toContain('#table');
  });

  it('fails closed for duplicate or missing exact partition bindings', async () => {
    const fields = [{ targetField: 'K', targetType: 'Text', sourceField: 'K', sourceType: 'STRING' }];
    const duplicateScript = `
      A: SQL SELECT K FROM dbo.First;
      A: SQL SELECT V FROM dbo.Second;
      C: SQL SELECT V FROM dbo.Third;
    `;
    const duplicate = buildPartitionM('A', fields, duplicateScript, createParameterRegistry());
    expect(duplicate).toMatchObject({ fidelity: 'placeholder', reason: 'partition_binding_ambiguous' });
    expect(duplicate.m).not.toContain('Item="First"');
    expect(duplicate.m).not.toContain('Item="Second"');
    const duplicateFidelity = analyzeLoadScriptFidelity(
      duplicateScript,
      undefined,
      undefined,
      ['A'],
    );
    expect(duplicateFidelity.requiresManualReview).toBe(true);
    expect(duplicateFidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'duplicate_table_label', tableName: 'A' }),
      expect.objectContaining({ code: 'partition_binding_ambiguous', tableName: 'A' }),
    ]));

    const missingScript = 'Other: SQL SELECT K FROM dbo.Other;';
    const missing = buildPartitionM('Missing', fields, missingScript, createParameterRegistry());
    expect(missing).toMatchObject({ fidelity: 'placeholder', reason: 'partition_binding_missing' });
    expect(missing.m).not.toContain('Item="Other"');
    const missingFidelity = analyzeLoadScriptFidelity(missingScript, undefined, undefined, ['Missing']);
    expect(missingFidelity.requiresManualReview).toBe(true);
    expect(missingFidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'partition_binding_missing', tableName: 'Missing' }),
    ]));

    const job = {
      id: 'ambiguous-partition', name: 'AmbiguousPartition', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'A', loadScript: duplicateScript, expressions: [] },
        dataTypeMapping: fields,
        mFidelity: duplicateFidelity,
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(job as any);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const tableA = dms.model.tables.find((table: any) => table.name === 'A');
    const rawExpression = tableA.partitions[0].source.expression as string | string[];
    const expression = Array.isArray(rawExpression) ? rawExpression.join('\n') : rawExpression;
    expect(expression).toContain('Table.FromRows');
    expect(expression).not.toContain('Item="First"');
    expect(expression).not.toContain('Item="Second"');

    const residentDuplicate = `
      First: LOAD SourceK FROM first.qvd;
      Second: LOAD SourceV FROM second.qvd;
      A: LOAD SourceK AS K RESIDENT First;
      A: LOAD SourceV AS V RESIDENT Second;
    `;
    const residentFidelity = analyzeLoadScriptFidelity(
      residentDuplicate,
      undefined,
      undefined,
      ['A'],
    );
    expect(residentFidelity.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'duplicate_table_label', tableName: 'A' }),
      expect.objectContaining({ code: 'partition_binding_ambiguous', tableName: 'A' }),
    ]));
    expect(residentFidelity.requiresManualReview).toBe(true);
  });

  it('marks empty and multipart SQL bindings for review without source fallback', () => {
    const malformed = [
      'dbo.[]',
      'dbo.""',
      '[].Table',
      'OtherDb.dbo.éFROM',
      'Server.OtherDb.dbo.Table',
    ];
    for (const source of malformed) {
      const fidelity = analyzeLoadScriptFidelity(`DifferentLabel: SQL SELECT K FROM ${source};`);
      expect(fidelity.requiresManualReview, source).toBe(true);
      expect(fidelity.tables[0].fidelity, source).toBe('manual_review');
      expect(fidelity.parserDiagnostics, source).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'sql_source_identifier_unsupported' }),
      ]));
      expect(fidelity.dataSources.some((item) => item.sourceTable === 'DifferentLabel'), source).toBe(false);
    }
    for (const joined of ['dbo.[]', 'OtherDb.dbo.Joined']) {
      const fidelity = analyzeLoadScriptFidelity(
        `DifferentLabel: SQL SELECT K FROM dbo.Base b JOIN ${joined} j ON b.K = j.K;`,
      );
      expect(fidelity.requiresManualReview, joined).toBe(true);
      expect(fidelity.parserDiagnostics, joined).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'sql_join_identifier_unsupported' }),
      ]));
      expect(fidelity.dataSources.some((item) => item.sourceTable === 'DifferentLabel'), joined).toBe(false);
    }
  });

  it('keeps keyword-looking URI path components out of dispatch and fidelity', () => {
    const fidelity = analyzeLoadScriptFidelity(`
      A: LOAD éWHERE, K FROM http://host/LOAD/SELECT/a.csv(txt)// real comment
      ;
      B: LOAD K FROM lib://Files/b.qvd;
    `);
    expect(fidelity.parserDiagnostics ?? []).toEqual([]);
    expect(fidelity.tables.map((table) => table.tableName)).toEqual(['A', 'B']);
    expect(fidelity.dataSources.find((source) => source.filePath?.includes('/LOAD/SELECT/'))?.filePath)
      .toBe('http://host/LOAD/SELECT/a.csv');
  });

  it('emits Csv.Document M + file-path Parameter for CSV LOAD (Task #13)', async () => {
    const loadScript = `
      Orders:
      LOAD OrderID, CustomerID FROM [lib://Sales/orders.csv]
        (txt, embedded labels, delimiter is ',');
    `;
    const mockJob = {
      id: 'task13-csv', name: 'Csv', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Orders', loadScript, expressions: [] },
        dataTypeMapping: [
          { targetField: 'OrderID', targetType: 'Int64', sourceField: 'OrderID', sourceType: 'INTEGER' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const partitionM = dms.model.tables[0].partitions[0].source.expression as string;
    expect(partitionM).toContain('Csv.Document(File.Contents');
    expect(partitionM).toContain('Delimiter=","');
    const paramNames = (dms.model.expressions as Array<{ name: string }>).map((p) => p.name);
    expect(paramNames.some((name) => /^P_orders_[0-9a-f]+_FilePath$/.test(name))).toBe(true);
  });

  it('parseQVDFile extracts <Script> tag from header XML and threads it through to real-M generation', async () => {
    const headerXml = `<?xml version="1.0" encoding="UTF-8"?>
<QvdTableHeader>
  <TableName>Customers</TableName>
  <CreatorDoc>QlikSense</CreatorDoc>
  <CreateUtcTime>2026-05-08T00:00:00Z</CreateUtcTime>
  <NoOfRecords>2</NoOfRecords>
  <Fields>
    <QvdFieldHeader>
      <FieldName>CustomerID</FieldName>
      <NumberFormat><Type>INTEGER</Type></NumberFormat>
      <Offset>0</Offset><Length>4</Length>
    </QvdFieldHeader>
    <QvdFieldHeader>
      <FieldName>Name</FieldName>
      <NumberFormat><Type>TEXT</Type></NumberFormat>
      <Offset>4</Offset><Length>32</Length>
    </QvdFieldHeader>
  </Fields>
  <Script><![CDATA[
    LIB CONNECT TO 'OurSqlServer';
    Customers:
    SQL SELECT CustomerID, Name FROM dbo.Customers;
  ]]></Script>
</QvdTableHeader>
\u0000binary-payload-trailer`;
    const buf = Buffer.from(headerXml, 'utf8');
    const parsed = await parseQVDFile(buf);
    expect(parsed.loadScript).toBeDefined();
    expect(parsed.loadScript).toContain("LIB CONNECT TO 'OurSqlServer'");
    expect(parsed.loadScript).toContain('SQL SELECT CustomerID, Name FROM dbo.Customers');

    const mockJob = {
      id: 'task13-e2e', name: 'CustomersE2E', status: 'completed' as const, userId: 'u',
      sourceFile: 'customers.qvd', sourceType: 'qvd' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: parsed.tableName,
          expressions: parsed.expressions,
          loadScript: parsed.loadScript,
        },
        dataTypeMapping: parsed.fields.map((f) => ({
          targetField: f.name, targetType: 'Text', sourceField: f.name, sourceType: f.type,
        })),
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const pbix = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(pbix);
    expect(validated.ok).toBe(true);
    const dms = JSON.parse(await (await JSZip.loadAsync(pbix)).file('DataModelSchema')!.async('string'));
    const partitionM = dms.model.tables[0].partitions[0].source.expression as string;
    expect(partitionM).toContain('Sql.Database(');
    expect(partitionM).not.toContain('Table.FromRows');
    const paramNames = (dms.model.expressions as Array<{ name: string }>).map((p) => p.name);
    expect(paramNames).toContain('P_OurSqlServer_Server');
    expect(paramNames).toContain('P_OurSqlServer_Database');
  });

  it('falls back to legacy Table.FromRows when loadScript is absent (Task #13 backward-compat)', async () => {
    const mockJob = {
      id: 'task13-fallback', name: 'NoScript', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvd', sourceType: 'qvd' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Legacy', expressions: [] },
        dataTypeMapping: [
          { targetField: 'A', targetType: 'Text', sourceField: 'A', sourceType: 'STRING' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const buf = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(buf);
    expect(validated.ok).toBe(true);
    const dms = JSON.parse(await (await JSZip.loadAsync(buf)).file('DataModelSchema')!.async('string'));
    const partitionM = dms.model.tables[0].partitions[0].source.expression as string;
    expect(partitionM).toContain('Table.FromRows');
    expect(dms.model.expressions).toBeUndefined();
  });

  it('analyzeLoadScriptFidelity classifies real vs placeholder tables (Task #13; PBIX_SCRIPT_V2=off legacy path)', () => {
    const prev = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'off';
    try {
      const summary = analyzeLoadScriptFidelity(`
        LIB CONNECT TO 'OurSqlServer';
        Customers: SQL SELECT * FROM dbo.Customers;
        Orders: LOAD * FROM [lib://Sales/orders.csv] (txt, embedded labels);
        Tmp: LOAD CustomerID RESIDENT Customers;
      `);
      expect(summary.counts).toEqual({ real: 2, placeholder: 1, manualReview: 0 });
      const realKinds = summary.dataSources.filter((d) => !d.requiresManualCompletion).map((d) => d.kind).sort();
      expect(realKinds).toEqual(['csv', 'sql_server']);
      expect(summary.tables.find((t) => t.tableName === 'Tmp')?.fidelity).toBe('placeholder');
    } finally {
      if (prev === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = prev;
    }
  });

  it('clamps a physically real table to manual review for an unaliased computed field', () => {
    const summary = analyzeLoadScriptFidelity(`
      Sales:
      LOAD Date(Floor(CreatedAt)), CustomerID
      FROM [lib://Data/sales.csv] (txt, embedded labels);
    `);
    expect(summary.tables).toHaveLength(1);
    expect(summary.tables[0]).toMatchObject({
      tableName: "Sales",
      fidelity: "manual_review",
      reason: "script_parser_review:expression_without_alias",
    });
    expect(summary.dataSources[0]).toMatchObject({ requiresManualCompletion: true });
    expect(summary.counts).toEqual({ real: 0, placeholder: 0, manualReview: 1 });
    expect(summary.requiresManualReview).toBe(true);
  });

  it('preserves global lexical diagnostics when no statements can be parsed', () => {
    const summary = analyzeLoadScriptFidelity(
      "Sales: LOAD CustomerID FROM sales.csv; /* unterminated",
    );
    expect(summary.tables).toEqual([]);
    expect(summary.dataSources).toEqual([]);
    expect(summary.truncated).toBe(true);
    expect(summary.requiresManualReview).toBe(true);
    expect(summary.parserDiagnostics).toEqual([
      expect.objectContaining({ code: "unterminated_block_comment" }),
    ]);
  });

  it('fails closed for parsed Qlik expressions that are not executable in M', () => {
    const summary = analyzeLoadScriptFidelity(`
      Sales:
      LOAD
        Date(Floor(CreatedAt)) AS BusinessDate,
        If(Code='a,b', 1, 0) AS Bucket,
        CustomerID
      FROM [lib://Data/sales.csv] (txt, embedded labels);
    `);
    expect(summary.tables[0].fidelity).toBe("placeholder");
    expect(summary.parserDiagnostics).toBeUndefined();
    expect(summary.requiresManualReview).toBe(true);
  });

  it('keeps MAPPING INLINE and unsupported SQL projections under manual review', () => {
    const mapping = analyzeLoadScriptFidelity(`MapA: MAPPING LOAD K, V INLINE [K,V
1,x];`);
    expect(mapping.tables[0]).toMatchObject({ tableName: "MapA", fidelity: "manual_review" });
    expect(mapping.requiresManualReview).toBe(true);
    expect(mapping.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "mapping_load_unsupported", tableName: "MapA" }),
    ]));

    const sql = analyzeLoadScriptFidelity(
      "A: SQL SELECT SUM(x), customer_id CustomerKey FROM dbo.A;",
    );
    expect(sql.tables[0]).toMatchObject({
      tableName: "A",
      fidelity: "manual_review",
      reason: "script_parser_review:expression_without_alias",
    });
    expect(sql.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));
  });

  it('surfaces Power BI case-collision evidence without folding Qlik identities', () => {
    const summary = analyzeLoadScriptFidelity(`
      A: LOAD K, k FROM a.qvd;
      a: LOAD Other FROM b.qvd;
    `);
    expect(summary.requiresManualReview).toBe(true);
    expect(summary.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_column_name_collision", tableName: "A" }),
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));
  });

  it('keeps ambiguous arithmetic non-ready while accepting complete CASE aliases', () => {
    const ambiguous = analyzeLoadScriptFidelity(
      "A: SQL SELECT x + y, z + v, CASE WHEN x = 1 THEN y END FROM dbo.A;",
    );
    expect(ambiguous.requiresManualReview).toBe(true);
    expect(ambiguous.counts.manualReview).toBe(1);
    expect(ambiguous.parserDiagnostics?.filter((item) => item.code === "expression_without_alias")).toHaveLength(3);

    const completeCase = analyzeLoadScriptFidelity(
      "A: SQL SELECT CASE WHEN x = 1 THEN y END CustomerKey FROM dbo.A;",
    );
    expect(completeCase.parserDiagnostics ?? []).toEqual([]);
    expect(completeCase.tables[0].fidelity).toBe("real");
    const emitted = buildPartitionM(
      "A",
      [{ targetField: "CustomerKey", targetType: "Text", sourceField: "CustomerKey", sourceType: "STRING" }],
      "A: SQL SELECT CASE WHEN x = 1 THEN y END CustomerKey FROM dbo.A;",
      createParameterRegistry(),
    );
    expect(emitted.fidelity).toBe("real");
    expect(emitted.m).toContain("Value.NativeQuery");
    expect(emitted.m).toContain("SELECT CASE WHEN x = 1 THEN y END CustomerKey FROM dbo.A");

    const oracle = analyzeLoadScriptFidelity(
      "LIB CONNECT TO 'OracleProd'; A: SQL SELECT COALESCE(K, 0) Value FROM APP.A;",
    );
    expect(oracle.tables[0].fidelity).not.toBe("real");
    expect(oracle.tables[0].reason).toContain("sql_projection_expression_unsupported");

    const repeated = analyzeLoadScriptFidelity(
      "T: SQL SELECT K AS A, K AS B FROM dbo.T;",
    );
    expect(repeated.tables[0].fidelity).toBe("real");
    const duplicateOutput = analyzeLoadScriptFidelity(
      "T: SQL SELECT K AS X, V AS X FROM dbo.T;",
    );
    expect(duplicateOutput.requiresManualReview).toBe(true);
    expect(duplicateOutput.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate_projection_output", tableName: "T" }),
    ]));
    const mixedWildcard = analyzeLoadScriptFidelity(
      "T: SQL SELECT *, K FROM dbo.T;",
    );
    expect(mixedWildcard.requiresManualReview).toBe(true);
    expect(mixedWildcard.tables[0].fidelity).toBe("manual_review");
    expect(mixedWildcard.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "mixed_wildcard_projection", tableName: "T" }),
    ]));
    const qlikLiterals = analyzeLoadScriptFidelity(
      "T: LOAD K, 'O''Brien' AS Person, 1 AS One, TRUE AS Yes, NULL AS Empty FROM [lib://Data/x.csv] (txt, embedded labels);",
    );
    expect(qlikLiterals.tables[0].fidelity).toBe("real");
    expect(qlikLiterals.requiresManualReview).toBeUndefined();
    const unsupportedQlik = analyzeLoadScriptFidelity(
      "T: LOAD K, If(K > 0, 'Y', 'N') AS Flag FROM [lib://Data/x.csv] (txt, embedded labels);",
    );
    expect(unsupportedQlik.tables[0].fidelity).toBe("placeholder");
    expect(unsupportedQlik.requiresManualReview).toBe(true);
  });

  it('keeps unsupported COLLATE implicit aliases under manual review', () => {
    const summary = analyzeLoadScriptFidelity(`
      A: SQL SELECT name COLLATE Latin1_General_CI_AS, AOnly FROM SA;
      B: SQL SELECT Latin1_General_CI_AS, BOnly FROM SB;
    `);
    expect(summary.requiresManualReview).toBe(true);
    expect(summary.tables.find((table) => table.tableName === "A")?.fidelity).toBe("manual_review");
    expect(summary.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "A" }),
    ]));

    const rest = analyzeLoadScriptFidelity(`
      LIB CONNECT TO 'Orders REST';
      R: SQL SELECT label COLLATE Rest_Collation, customer_id CustomerKey
      FROM JSON (wrap on) "root";
    `);
    expect(rest.requiresManualReview).toBe(true);
    expect(rest.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", tableName: "R" }),
    ]));
  });

  it('distinguishes auto-concatenated case variants from retained collisions', () => {
    const autoConcat = analyzeLoadScriptFidelity(
      "A: LOAD K FROM a.qvd; a: LOAD K FROM b.qvd;",
    );
    expect(autoConcat.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", tableName: "a" }),
    ]));
    expect(autoConcat.parserDiagnostics?.some((item) => item.code === "powerbi_table_name_collision") ?? false).toBe(false);

    const retained = analyzeLoadScriptFidelity(
      "A: LOAD K FROM a.qvd; a: NOCONCATENATE LOAD K FROM b.qvd;",
    );
    expect(retained.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));
  });

  it.each(["Ｔ", "é", "é"])(
    'keeps bare Unicode CONCATENATE target %s in clean M-fidelity flow',
    (target) => {
      const summary = analyzeLoadScriptFidelity(`
        ${target}: LOAD K FROM a.qvd;
        CONCATENATE (${target}) LOAD V FROM b.qvd;
        C: LOAD V, COnly FROM c.qvd;
      `);
      expect(summary.tables).toHaveLength(3);
      expect(summary.parserDiagnostics ?? []).toEqual([]);
      expect(summary.requiresManualReview).toBe(true);
    },
  );

  it('marks unmatched LOAD-bearing dispatch for M-fidelity review', () => {
    const summary = analyzeLoadScriptFidelity("ODD PREFIX LOAD K FROM a.qvd;");
    expect(summary.tables).toEqual([]);
    expect(summary.requiresManualReview).toBe(true);
    expect(summary.parserDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unparsed_load_bearing_statement" }),
    ]));
  });

  it('keeps consecutive URI loads and Unicode keyword-tail fields clean in M-fidelity', () => {
    const summary = analyzeLoadScriptFidelity(`
      A: LOAD éFROM, K FROM lib://Files/a.qvd; B: LOAD é, BOnly FROM http://host/b.csv;
      C: LOAD K, COnly FROM [lib://Files/c.qvd]; // real comment
    `);
    expect(summary.tables.map((table) => table.tableName)).toEqual(["A", "B", "C"]);
    expect(summary.parserDiagnostics ?? []).toEqual([]);
    expect(summary.requiresManualReview).toBe(true);
    expect(summary.dataSources.map((source) => source.filePath)).toContain("http://host/b.csv");
  });

  it('analyzeLoadScriptFidelity flags placeholder LOADs with requiresManualCompletion (RESIDENT placeholder, INLINE real; PBIX_SCRIPT_V2=off legacy path)', () => {
    const prev = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'off';
    try {
    const summary = analyzeLoadScriptFidelity(`
      Real: LOAD * FROM [lib://X/data.csv] (txt);
      Tmp1: LOAD * RESIDENT Real;
      Tmp2: LOAD * INLINE [a,b
      1,2];
    `);
    // Task #296: INLINE literals are self-contained (the data IS the
    // statement), so the shared emitter ships real M for them on BOTH the
    // legacy and V2 paths — only RESIDENT stays placeholder with V2 off.
    expect(summary.counts).toEqual({ real: 2, placeholder: 1, manualReview: 0 });
    const real = summary.dataSources.filter((d) => !d.requiresManualCompletion);
    const manual = summary.dataSources.filter((d) => d.requiresManualCompletion);
    expect(real.map((d) => d.kind).sort()).toEqual(['csv', 'inline']);
    expect(manual).toHaveLength(1);
    expect(manual.map((d) => d.name)).toEqual(['Manual review: Tmp1']);
    expect(manual.every((d) => d.type === 'other')).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = prev;
    }
  });

  it('linkDiscoveredDataSourcesToJob upserts data_sources and creates dependencies (idempotent on name)', async () => {
    const summary = analyzeLoadScriptFidelity(`
      LIB CONNECT TO 'OurSqlServer';
      Customers: SQL SELECT * FROM dbo.Customers;
      Orders: LOAD * FROM [lib://Sales/orders.csv] (txt, embedded labels);
    `);
    const existing: Array<{ id: string; name: string }> = [
      { id: 'pre-existing-id', name: 'OurSqlServer' },
    ];
    const created: any[] = [];
    const deps: any[] = [];
    const fakeStorage = {
      getDataSources: async () => existing,
      createDataSource: async (input: any) => {
        const row = { id: `new-${created.length + 1}`, name: input.name };
        created.push({ ...input, id: row.id });
        existing.push(row);
        return row;
      },
      createDependency: async (input: any) => {
        deps.push(input);
        return input;
      },
    };
    const result = await linkDiscoveredDataSourcesToJob('job-1', summary, fakeStorage);
    expect(result.reused).toBe(1);
    expect(result.created).toBe(1);
    expect(result.dependenciesAdded).toBe(2);
    expect(deps.find((d) => d.dataSourceId === 'pre-existing-id')).toMatchObject({
      jobId: 'job-1',
      usageType: 'load_script',
      tableName: 'Customers',
    });
    expect(created[0]).toMatchObject({ type: 'other' });
  });

  it('linkDiscoveredDataSourcesToJob writes manual_review_required dependency for placeholder LOADs (RESIDENT placeholder, INLINE real; PBIX_SCRIPT_V2=off legacy path)', async () => {
    const prev = process.env.PBIX_SCRIPT_V2;
    process.env.PBIX_SCRIPT_V2 = 'off';
    let summary;
    try {
    summary = analyzeLoadScriptFidelity(`
      Tmp1: LOAD * RESIDENT Customers;
      Tmp2: LOAD * INLINE [a,b
      1,2];
    `);
    } finally {
      if (prev === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = prev;
    }
    const created: any[] = [];
    const deps: any[] = [];
    const fakeStorage = {
      getDataSources: async () => [],
      createDataSource: async (input: any) => {
        const row = { id: `new-${created.length + 1}`, name: input.name };
        created.push({ ...input, id: row.id });
        return row;
      },
      createDependency: async (input: any) => { deps.push(input); return input; },
    };
    const result = await linkDiscoveredDataSourcesToJob('job-x', summary, fakeStorage);
    expect(result.created).toBe(2);
    expect(result.dependenciesAdded).toBe(2);
    expect(created.every((c) => c.type === 'other')).toBe(true);
    // Tmp1 (RESIDENT) stays a manual-review placeholder with V2 off; Tmp2
    // (INLINE) is a real source since Task #296, so it links as an ordinary
    // load_script dependency under its own table name.
    expect(created.map((c) => c.name).sort()).toEqual(['Manual review: Tmp1', 'Tmp2']);
    const manualDep = deps.find((d) => d.usageType === 'manual_review_required');
    expect(manualDep).toBeDefined();
    expect(typeof manualDep.queryText).toBe('string');
    expect(manualDep.queryText.length).toBeGreaterThan(0);
    const realDep = deps.find((d) => d.usageType === 'load_script');
    expect(realDep).toBeDefined();
  });

  it('PBIX_SCRIPT_V2 flag wires V2 translators through analyzeLoadScriptFidelity (Task #84; default flipped on in #105)', () => {
    const prev = process.env.PBIX_SCRIPT_V2;
    try {
      // Default (unset) — flipped on in #105: RESIDENT becomes real,
      // BINARY becomes manual_review.
      delete process.env.PBIX_SCRIPT_V2;
      const def = analyzeLoadScriptFidelity(`
        Orders: LOAD CustomerID, Total FROM [lib://X/orders.csv] (txt, embedded labels);
        Filtered:
        NOCONCATENATE LOAD CustomerID, Total RESIDENT Orders WHERE Total > 100;
        BINARY [lib://Apps/upstream.qvf];
      `);
      const defFiltered = def.tables.find((t) => t.tableName === 'Filtered');
      const defBinary = def.tables.find((t) => t.sourceKind === 'binary');
      expect(defFiltered?.fidelity, JSON.stringify(defFiltered)).toBe('real');
      expect(defBinary?.fidelity).toBe('manual_review');

      // Explicit opt-out (=off) — RESIDENT collapses to legacy placeholder.
      process.env.PBIX_SCRIPT_V2 = 'off';
      const off = analyzeLoadScriptFidelity(`
        Orders: LOAD CustomerID, Total FROM [lib://X/orders.csv] (txt, embedded labels);
        Filtered:
        NOCONCATENATE LOAD CustomerID, Total RESIDENT Orders WHERE Total > 100;
      `);
      expect(off.tables.find((t) => t.tableName === 'Filtered')?.fidelity).toBe('placeholder');

      // Explicit opt-in (=on) — same as default; matches the legacy contract.
      process.env.PBIX_SCRIPT_V2 = 'on';
      const on = analyzeLoadScriptFidelity(`
        Orders: LOAD CustomerID, Total FROM [lib://X/orders.csv] (txt, embedded labels);
        Filtered:
        NOCONCATENATE LOAD CustomerID, Total RESIDENT Orders WHERE Total > 100;
        BINARY [lib://Apps/upstream.qvf];
      `);
      const onFiltered = on.tables.find((t) => t.tableName === 'Filtered');
      const onBinary = on.tables.find((t) => t.sourceKind === 'binary');
      expect(onFiltered?.fidelity).toBe('real');
      expect(onBinary?.fidelity).toBe('manual_review');
    } finally {
      if (prev === undefined) delete process.env.PBIX_SCRIPT_V2;
      else process.env.PBIX_SCRIPT_V2 = prev;
    }
  });

  it('persists review evidence for V2 external-query self references', () => {
    const resident = analyzeLoadScriptFidelity('Source: LOAD K RESIDENT Source;');
    expect(resident.tables).toEqual([
      expect.objectContaining({
        tableName: 'Source',
        fidelity: 'placeholder',
        reason: 'resident_external_query_self_reference',
      }),
    ]);
    expect(resident.requiresManualReview).toBe(true);

    const concat = analyzeLoadScriptFidelity(
      'Combined: CONCATENATE (Combined) LOAD K FROM [lib://X/input.csv] (txt, embedded labels);',
    );
    expect(concat.tables).toEqual([
      expect.objectContaining({
        tableName: 'Combined',
        fidelity: 'placeholder',
        reason: expect.stringContaining('concatenate_external_query_self_reference'),
      }),
    ]);
    expect(concat.requiresManualReview).toBe(true);
  });

  it('persists non-real fidelity for unmaterialized automatic concatenation and RESIDENT cycles', () => {
    const automatic = analyzeLoadScriptFidelity(`
      A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
      B: LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
    `);
    expect(automatic.tables.find((table) => table.tableName === 'B')).toEqual(
      expect.objectContaining({
        fidelity: 'placeholder',
        reason: expect.stringContaining('implicit_concatenation_unmaterialized'),
      }),
    );
    expect(automatic.requiresManualReview).toBe(true);

    const cycleScript =
      'A: NOCONCATENATE LOAD KA RESIDENT B; B: NOCONCATENATE LOAD KB RESIDENT A;';
    const cycle = analyzeLoadScriptFidelity(cycleScript);
    expect(cycle.tables).toEqual([
      expect.objectContaining({ tableName: 'A', fidelity: 'placeholder', reason: 'resident_dependency_cycle' }),
      expect.objectContaining({ tableName: 'B', fidelity: 'placeholder', reason: 'resident_dependency_cycle' }),
    ]);
    const partition = buildPartitionM(
      'A',
      [{ targetField: 'KA', targetType: 'text' }],
      cycleScript,
      createParameterRegistry(),
    );
    expect(partition.fidelity).toBe('placeholder');
    expect(partition.reason).toBe('resident_dependency_cycle');
    expect(partition.m).toContain('Replace this placeholder with a real source binding');
    expect(partition.m).not.toContain('Record.Field(#shared, "B")');
  });

  it('analyzeLoadScriptFidelity emits DataSourcesTable-aligned shape (name + type)', () => {
    const summary = analyzeLoadScriptFidelity(`
      LIB CONNECT TO 'OurSqlServer';
      Customers: SQL SELECT * FROM dbo.Customers;
      Orders: LOAD * FROM [lib://Sales/orders.csv] (txt, embedded labels);
    `);
    const sql = summary.dataSources.find((d) => d.kind === 'sql_server');
    expect(sql).toMatchObject({ name: 'OurSqlServer', type: 'sql_server' });
    const csv = summary.dataSources.find((d) => d.kind === 'csv');
    expect(csv).toMatchObject({ type: 'other' });
    expect(csv?.name).toMatch(/orders\.csv|Sales/);
  });

  it('uses expression library for known translations', async () => {
    const expressionLibrary = new Map<string, string>();
    expressionLibrary.set('Sum(Sales)', 'SUM([Sales])');

    const mockJob = {
      id: 'test-id',
      name: 'LibraryJob',
      status: 'completed' as const,
      userId: 'user-1',
      sourceFile: 'test.qvd',
      sourceType: 'qvd' as const,
      targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: {
          tableName: 'Sales',
          expressions: [
            { name: 'Total', expression: 'Sum(Sales)' },
          ],
        },
        dataTypeMapping: [],
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      progress: 100,
      errorMessage: null,
      targetFile: null,
    };

    const result = await generatePBIXFile(mockJob as any, expressionLibrary);
    expect(Buffer.isBuffer(result)).toBe(true);
  });
});

describe('QVF round-trip integration (Task #24)', () => {
  /**
   * Builds a synthetic QVF zip with one sheet carrying three objects
   * (bar chart, KPI, text card) and runs through the real parser →
   * generatePBIXFile pipeline. Asserts Report/Layout sections +
   * visualContainers shapes are produced from the parsed sheet rather
   * than the legacy empty fallback. This is the fixture-based
   * integration coverage gate for the visual translator.
   */
  async function buildSyntheticQvf(): Promise<Buffer> {
    const zip = new JSZip();
    zip.file(
      'sheets/sheet-1.json',
      JSON.stringify({
        qInfo: { qId: 'sheet-1' },
        qMetaDef: { title: 'Sales Overview' },
        cells: [
          { name: 'obj-bar', col: 0, row: 0, colspan: 12, rowspan: 8 },
          { name: 'obj-kpi', col: 12, row: 0, colspan: 12, rowspan: 4 },
          { name: 'obj-text', col: 12, row: 4, colspan: 12, rowspan: 4 },
        ],
      }),
    );
    zip.file(
      'objects/obj-bar.json',
      JSON.stringify({
        qInfo: { qId: 'obj-bar', qType: 'barchart' },
        qMetaDef: { title: 'Sales by Region' },
        visualization: 'barchart',
        qHyperCubeDef: {
          qDimensions: [{ qDef: { qFieldDefs: ['Region'] } }],
          qMeasures: [
            {
              qDef: {
                qDef: 'Sum(Sales)',
                qLabel: 'Total Sales',
                qAttrExprDefs: [{ qExpression: "if(Sum(Sales) > 1000, 'green', 'red')", qAttribute: true }],
              },
            },
          ],
        },
      }),
    );
    zip.file(
      'objects/obj-kpi.json',
      JSON.stringify({
        qInfo: { qId: 'obj-kpi', qType: 'kpi' },
        qMetaDef: { title: 'YTD Sales' },
        visualization: 'kpi',
        qHyperCubeDef: { qMeasures: [{ qDef: { qDef: 'Sum(Sales)', qLabel: 'YTD' } }] },
      }),
    );
    zip.file(
      'objects/obj-text.json',
      JSON.stringify({
        qInfo: { qId: 'obj-text', qType: 'text-image' },
        qMetaDef: { title: 'Notes' },
        visualization: 'text-image',
        text: 'Quarterly review',
      }),
    );
    return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
  }

  it('parses a QVF zip into ParsedQlikSheet[] (honest: real sheets, empty fields, no fabricated schema)', async () => {
    const buf = await buildSyntheticQvf();
    const result = await parseQVDFile(buf);
    expect(result.qlikSheets).toBeDefined();
    expect(result.qlikSheets!.length).toBe(1);
    expect(result.qlikSheets![0].objects.length).toBe(3);
    const types = result.qlikSheets![0].objects.map((o) => o.chartType).sort();
    expect(types).toEqual(['bar_chart', 'kpi', 'text_object']);
    // Honesty policy: a QVF with no QVD binary header yields NO field/record
    // metadata — represented honestly as empty, never a fabricated schema.
    expect(result.fields).toEqual([]);
    expect(result.fieldCount).toBe(0);
    expect(result.recordCount).toBe(0);
    expect(result.expressions).toEqual([]);
    expect(result.tableName).not.toBe('HealthcareData');
  });

  it('generates a PBIX whose Report/Layout has translated visuals (not legacy empty; PBIX_VISUALS_V2=off legacy CF shape)', async () => {
    // Locks the V1 CF carry-over shape (Task #24). The V2 CF translator
    // (#83 review-fix v1) refactored CF to bind to the resolved measure
    // name and emits a different selector shape; that path is covered by
    // the V2-specific tests in visualMappingSpec.test.ts.
    const prev = process.env.PBIX_VISUALS_V2;
    process.env.PBIX_VISUALS_V2 = 'off';
    try {
    const buf = await buildSyntheticQvf();
    const parsed = await parseQVDFile(buf);
    const mockJob = {
      id: 'task24-int', name: 'QvfRoundTrip', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Sales', qlikSheets: parsed.qlikSheets, expressions: [] },
        dataTypeMapping: [
          { targetField: 'Region', targetType: 'Text', sourceField: 'Region', sourceType: 'STRING' },
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const pbix = await generatePBIXFile(mockJob as any);
    const validated = await validatePbixBuffer(pbix);
    expect(validated.ok).toBe(true);

    const layoutRaw = await (await JSZip.loadAsync(pbix)).file('Report/Layout')!.async('string');
    const layout = JSON.parse(layoutRaw);
    expect(layout.sections).toBeDefined();
    expect(layout.sections.length).toBe(1);
    expect(layout.sections[0].displayName).toBe('Sales Overview');

    const containers = layout.sections[0].visualContainers as Array<{ config: string }>;
    expect(containers.length).toBe(3);
    const visualTypes = containers.map((c) => {
      const cfg = JSON.parse(c.config);
      return cfg.singleVisual?.visualType as string;
    });
    expect(visualTypes).toContain('clusteredColumnChart');
    expect(visualTypes).toContain('card');
    expect(visualTypes).toContain('textbox');

    // Conditional formatting carry-over (Task #24): bar chart's CF expression
    // must round-trip onto its visual.objects.dataPoint.
    const barCfg = JSON.parse(
      containers.find((c) => JSON.parse(c.config).singleVisual?.visualType === 'clusteredColumnChart')!.config,
    );
    const dataPoint = barCfg.singleVisual?.objects?.dataPoint;
    expect(dataPoint).toBeDefined();
    const cfLiteral = dataPoint[0].properties.qlikColorExpression.expr.Literal.Value as string;
    expect(cfLiteral).toContain("Sum(Sales)");
    expect(cfLiteral).toContain("'green'");
    } finally {
      if (prev === undefined) delete process.env.PBIX_VISUALS_V2;
      else process.env.PBIX_VISUALS_V2 = prev;
    }
  });

  it('downloaded PBIX (post-worker, qlikSheets persisted on report) renders translated visuals', async () => {
    // Simulates the /api/download/:id path: worker has already parsed and
    // stamped qlikSheets onto conversionReport.qvdMetadata. The generator
    // must hydrate Report/Layout from that persisted shape — not from a
    // re-parse of the original buffer.
    const buf = await buildSyntheticQvf();
    const parsed = await parseQVDFile(buf);
    const persistedReport = {
      qvdMetadata: {
        tableName: 'Sales',
        // Strip class-instance-only methods by JSON round-tripping —
        // matches what's actually stored in the DB via Kysely.
        qlikSheets: JSON.parse(JSON.stringify(parsed.qlikSheets)),
        expressions: [],
      },
      dataTypeMapping: [
        { targetField: 'Region', targetType: 'Text', sourceField: 'Region', sourceType: 'STRING' },
      ],
    };
    const mockJob = {
      id: 'task24-dl', name: 'Download', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: persistedReport,
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const pbix = await generatePBIXFile(mockJob as any);
    const layout = JSON.parse(await (await JSZip.loadAsync(pbix)).file('Report/Layout')!.async('string'));
    const containers = layout.sections[0].visualContainers;
    expect(containers.length).toBe(3);
  });

  it('binding-resolver: visual projections name model entities, and registered measures land in DataModelSchema', async () => {
    // Regression for the Task #24 fix-up: (1) projections must reference
    // sanitized targetField column names, not raw Qlik field names; (2) any
    // measure the visual references that wasn't already translated must be
    // auto-registered into model.tables[0].measures BEFORE DataModelSchema
    // is written to the zip — otherwise Power BI Desktop refuses to bind
    // the visual.
    const sheets = [
      {
        sheetId: 's1',
        title: 'Page 1',
        ordinal: 0,
        objects: [
          {
            qlikObjectId: 'v1',
            chartType: 'bar_chart' as const,
            subtype: 'column',
            title: 'Sales by Region',
            dimensions: [{ label: 'Region', field: 'Sales by Region', isExpression: false }],
            measures: [{ label: 'Total Sales', qlikExpression: 'Sum(Sales)' }],
            sortOrder: [],
            rawType: 'barchart',
          },
        ],
      },
    ];
    const mockJob = {
      id: 'task24-binding', name: 'Binding', status: 'completed' as const, userId: 'u',
      sourceFile: 'x.qvf', sourceType: 'qvf' as const, targetFormat: 'pbix' as const,
      conversionReport: {
        qvdMetadata: { tableName: 'Sales', qlikSheets: sheets, expressions: [] },
        dataTypeMapping: [
          { targetField: 'Sales_by_Region', targetType: 'Text', sourceField: 'Sales by Region', sourceType: 'STRING' },
          { targetField: 'Sales', targetType: 'Double', sourceField: 'Sales', sourceType: 'REAL' },
        ],
      },
      createdAt: new Date(), updatedAt: new Date(), progress: 100, errorMessage: null, targetFile: null,
    };
    const pbix = await generatePBIXFile(mockJob as any);
    const zip = await JSZip.loadAsync(pbix);
    const layout = JSON.parse(await zip.file('Report/Layout')!.async('string'));
    const cfg = JSON.parse(layout.sections[0].visualContainers[0].config);
    expect(cfg.singleVisual.projections.Category[0].queryRef).toBe('Sales.Sales_by_Region');
    expect(cfg.singleVisual.projections.Y[0].queryRef).toBe('Sales.Total_Sales');

    const dms = JSON.parse(await zip.file('DataModelSchema')!.async('string'));
    const measureNames = (dms.model.tables[0].measures as Array<{ name: string }>).map((m) => m.name);
    expect(measureNames).toContain('Total_Sales');
    const reg = (dms.model.tables[0].measures as Array<{ name: string; expression: string; description: string }>).find((m) => m.name === 'Total_Sales')!;
    expect(reg.description).toContain('Sum(Sales)');
    expect(reg.expression).toContain('TODO(analyst)');
  });
});
