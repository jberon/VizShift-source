/**
 * Synthetic sample Qlik applications for the demo-data loader
 * (Settings → Sample data, POST /api/seed).
 *
 * Each builder returns a hybrid QVF buffer:
 *
 *   [ QvdTableHeader XML head ][ zip tail: sheets/*.json + objects/*.json ]
 *
 * - The XML head is what `parseQVDFile` reads — table name, typed fields,
 *   CalcFields (Qlik expressions) and the load script. Same code path a
 *   real customer QVW/QVF takes.
 * - The zip tail is what `tryParseQvfSheetsFromZip` reads — sheet/object
 *   descriptors that drive the real visual translator. JSZip locates the
 *   zip central directory from the END of the buffer, so the prepended
 *   XML head does not disturb it (locked in by sampleQlikApps.test.ts).
 *
 * HONESTY POLICY: nothing in this file fabricates conversion RESULTS.
 * These are synthetic INPUTS — invented, PHI-free hospital apps. Every
 * number the UI shows after seeding (confidence, DAX, M, visual outcomes,
 * fidelity) is produced by the real conversion pipeline at load time.
 * Jobs created from these files are tagged `sample-data` and labeled in
 * the UI; removal deletes exactly those jobs.
 *
 * Supply-chain attribution (Task #406): each app's load script references
 * exactly one .qvd, and the pipeline stamps that file's basename onto the
 * qvd-kind mFidelity rows (`qvdBasename`) — the PRIMARY per-file
 * attribution path of job_qvd_index. Demo seeds must never lean on the
 * pre-#388 single-file legacy fallback; sampleQlikApps.test.ts locks this.
 */
import JSZip from "jszip";

export interface SampleQlikApp {
  /** Stable slug (also used in the source file name). */
  id: string;
  /** Job display name. */
  name: string;
  /** Source file name shown in the UI. */
  fileName: string;
  department: string;
  priority: "critical" | "high" | "normal" | "low";
  buffer: Buffer;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface FieldSpec {
  name: string;
  /** QVD NumberFormat type: TEXT | INTEGER | REAL | DATE | TIME | TIMESTAMP | MONEY */
  type: string;
}

interface CalcFieldSpec {
  name: string;
  expression: string;
  comment?: string;
}

function buildHeaderXml(spec: {
  tableName: string;
  creatorDoc: string;
  createUtcTime: string;
  noOfRecords: number;
  fields: FieldSpec[];
  calcFields: CalcFieldSpec[];
  script: string;
}): string {
  const fieldsXml = spec.fields
    .map(
      (f) =>
        `<QvdFieldHeader><FieldName>${xmlEscape(f.name)}</FieldName>` +
        `<NumberFormat><Type>${xmlEscape(f.type)}</Type></NumberFormat></QvdFieldHeader>`,
    )
    .join("");
  const calcXml = spec.calcFields
    .map(
      (c) =>
        `<CalcField><FieldName>${xmlEscape(c.name)}</FieldName>` +
        `<Expression>${xmlEscape(c.expression)}</Expression>` +
        (c.comment ? `<Comment>${xmlEscape(c.comment)}</Comment>` : "") +
        `</CalcField>`,
    )
    .join("");
  return (
    `<QvdTableHeader>` +
    `<TableName>${xmlEscape(spec.tableName)}</TableName>` +
    `<CreatorDoc>${xmlEscape(spec.creatorDoc)}</CreatorDoc>` +
    `<CreateUtcTime>${xmlEscape(spec.createUtcTime)}</CreateUtcTime>` +
    `<NoOfRecords>${spec.noOfRecords}</NoOfRecords>` +
    `<Fields>${fieldsXml}</Fields>` +
    `<CalcFields>${calcXml}</CalcFields>` +
    `<Script>${xmlEscape(spec.script)}</Script>` +
    `</QvdTableHeader>`
  );
}

/** Raw Qlik sheet/object descriptor JSON (wire format `qlikObjectParser` reads). */
type SheetJson = Record<string, unknown>;
type ObjectJson = Record<string, unknown>;

async function buildHybridQvf(
  headerXml: string,
  sheets: Array<{ entryName: string; json: SheetJson }>,
  objects: Array<{ entryName: string; json: ObjectJson }>,
): Promise<Buffer> {
  const zip = new JSZip();
  for (const s of sheets) zip.file(`sheets/${s.entryName}.json`, JSON.stringify(s.json));
  for (const o of objects) zip.file(`objects/${o.entryName}.json`, JSON.stringify(o.json));
  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return Buffer.concat([Buffer.from(headerXml, "utf-8"), zipBuf]);
}

/** Shorthand for a hypercube chart object descriptor. */
function chart(opts: {
  qId: string;
  qType: string;
  title: string;
  dims?: string[];
  measures?: Array<{ def: string; label: string; fmt?: string }>;
  extra?: Record<string, unknown>;
}): ObjectJson {
  return {
    qInfo: { qId: opts.qId, qType: opts.qType },
    title: opts.title,
    qHyperCubeDef: {
      qDimensions: (opts.dims ?? []).map((d) => ({ qDef: { qFieldDefs: [d] } })),
      qMeasures: (opts.measures ?? []).map((m) => ({
        qDef: {
          qDef: m.def,
          qLabel: m.label,
          ...(m.fmt ? { qNumFormat: { qFmt: m.fmt } } : {}),
        },
      })),
    },
    ...(opts.extra ?? {}),
  };
}

function filterPane(qId: string, title: string, field: string): ObjectJson {
  return {
    qInfo: { qId, qType: "filterpane" },
    title,
    qListObjectDef: { qDef: { qFieldDefs: [field] } },
  };
}

function sheet(opts: {
  qId: string;
  title: string;
  cells: Array<{ name: string; col: number; row: number; colspan: number; rowspan: number }>;
}): SheetJson {
  return {
    qInfo: { qId: opts.qId, qType: "sheet" },
    qMetaDef: { title: opts.title },
    cells: opts.cells,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// App 1 — Cardiology KPI Dashboard
// ─────────────────────────────────────────────────────────────────────────────

async function buildCardiologyKpi(): Promise<SampleQlikApp> {
  const script = [
    `SET vCurrentYear = 2026;`,
    ``,
    `WardLookup:`,
    `LOAD * INLINE [`,
    `Ward, WardName, Campus`,
    `CARD1, Cardiology ICU, Main`,
    `CARD2, Cardiac Stepdown, Main`,
    `CATH1, Cath Lab Recovery, East`,
    `];`,
    ``,
    `CardiologyEncounters:`,
    `LOAD`,
    `  EncounterId,`,
    `  Ward,`,
    `  PatientClass,`,
    `  Year,`,
    `  AdmitDate,`,
    `  DischargeDate,`,
    `  LengthOfStayDays,`,
    `  EjectionFraction,`,
    `  DoorToBalloonMinutes,`,
    `  Readmission30d,`,
    `  TotalCharges`,
    `FROM [lib://Clinical/CardiologyEncounters.qvd] (qvd);`,
  ].join("\n");

  const headerXml = buildHeaderXml({
    tableName: "CardiologyEncounters",
    creatorDoc: "Cardiology KPI Dashboard.qvf",
    createUtcTime: "2026-06-14 07:32:11",
    noOfRecords: 184_220,
    fields: [
      { name: "EncounterId", type: "INTEGER" },
      { name: "Ward", type: "TEXT" },
      { name: "PatientClass", type: "TEXT" },
      { name: "Year", type: "INTEGER" },
      { name: "AdmitDate", type: "DATE" },
      { name: "DischargeDate", type: "DATE" },
      { name: "LengthOfStayDays", type: "REAL" },
      { name: "EjectionFraction", type: "REAL" },
      { name: "DoorToBalloonMinutes", type: "INTEGER" },
      { name: "Readmission30d", type: "INTEGER" },
      { name: "TotalCharges", type: "MONEY" },
    ],
    calcFields: [
      {
        name: "TotalEncounters",
        expression: "Count(distinct EncounterId)",
        comment: "Distinct cardiology encounters",
      },
      {
        name: "AvgLengthOfStay",
        expression: "Avg(LengthOfStayDays)",
        comment: "Average LOS in days",
      },
      {
        name: "CurrentYearCharges",
        expression: "Sum({<Year={2026}>} TotalCharges)",
        comment: "Total charges, current year only (set analysis)",
      },
      {
        name: "AcuteDoorToBalloon",
        expression: "Avg({<PatientClass={'Inpatient','Observation'}>} DoorToBalloonMinutes)",
        comment: "Door-to-balloon minutes for acute classes (multi-value set)",
      },
      {
        name: "ReadmissionRate30d",
        expression: "Sum(Readmission30d) / Count(distinct EncounterId)",
        comment: "30-day readmission rate",
      },
      {
        name: "WardChargesRank",
        expression: "Rank(Sum(TotalCharges))",
        comment: "Ward ranking by total charges",
      },
      {
        name: "PriorEncounterFlag",
        expression: "If(Peek('EncounterId') = EncounterId, 0, 1)",
        comment: "Script-order dependent flag (expected: manual rewrite)",
      },
    ],
    script,
  });

  const objects = [
    chart({
      qId: "CARD-KPI-LOS",
      qType: "kpi",
      title: "Avg Length of Stay",
      measures: [{ def: "Avg(LengthOfStayDays)", label: "Avg LOS (days)", fmt: "#,##0.0" }],
    }),
    chart({
      qId: "CARD-KPI-D2B",
      qType: "kpi",
      title: "Door-to-Balloon",
      measures: [
        {
          def: "Avg({<PatientClass={'Inpatient','Observation'}>} DoorToBalloonMinutes)",
          label: "Door-to-balloon (min)",
          fmt: "#,##0",
        },
      ],
    }),
    chart({
      qId: "CARD-BAR-WARD",
      qType: "barchart",
      title: "Charges by Ward",
      dims: ["Ward"],
      measures: [{ def: "Sum(TotalCharges)", label: "Total charges", fmt: "$#,##0" }],
    }),
    chart({
      qId: "CARD-LINE-READMIT",
      qType: "linechart",
      title: "Readmission Rate Trend",
      dims: ["AdmitDate"],
      measures: [
        {
          def: "Sum(Readmission30d) / Count(distinct EncounterId)",
          label: "30-day readmission rate",
          fmt: "0.0%",
        },
      ],
    }),
    chart({
      qId: "CARD-TABLE-DETAIL",
      qType: "table",
      title: "Encounter Detail",
      dims: ["EncounterId", "Ward", "PatientClass"],
      measures: [
        { def: "Sum(TotalCharges)", label: "Charges", fmt: "$#,##0" },
        { def: "Avg(EjectionFraction)", label: "Avg EF %" },
      ],
    }),
    filterPane("CARD-FILTER-WARD", "Ward filter", "Ward"),
  ];

  const sheets = [
    sheet({
      qId: "CARD-SH-OVERVIEW",
      title: "Cardiology Overview",
      cells: [
        { name: "CARD-KPI-LOS", col: 0, row: 0, colspan: 6, rowspan: 3 },
        { name: "CARD-KPI-D2B", col: 6, row: 0, colspan: 6, rowspan: 3 },
        { name: "CARD-BAR-WARD", col: 0, row: 3, colspan: 12, rowspan: 5 },
        { name: "CARD-FILTER-WARD", col: 12, row: 0, colspan: 4, rowspan: 8 },
      ],
    }),
    sheet({
      qId: "CARD-SH-QUALITY",
      title: "Readmissions & Detail",
      cells: [
        { name: "CARD-LINE-READMIT", col: 0, row: 0, colspan: 12, rowspan: 4 },
        { name: "CARD-TABLE-DETAIL", col: 0, row: 4, colspan: 16, rowspan: 6 },
      ],
    }),
  ];

  return {
    id: "cardiology-kpi-dashboard",
    name: "Cardiology KPI Dashboard",
    fileName: "Cardiology KPI Dashboard.qvf",
    department: "Cardiology",
    priority: "high",
    buffer: await buildHybridQvf(
      headerXml,
      sheets.map((s, i) => ({ entryName: `sheet-${i}`, json: s })),
      objects.map((o) => ({ entryName: String(o.qInfo && (o.qInfo as { qId: string }).qId), json: o })),
    ),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// App 2 — ED Throughput (includes Section Access → RLS showcase)
// ─────────────────────────────────────────────────────────────────────────────

async function buildEdThroughput(): Promise<SampleQlikApp> {
  const script = [
    `SECTION ACCESS;`,
    `LOAD * INLINE [`,
    `ACCESS, NTNAME, REDUCTION`,
    `ADMIN, CORP\\PBISVC, *`,
    `USER, CORP\\EDDIRECTOR, Emergency`,
    `USER, CORP\\CMO, *`,
    `];`,
    `SECTION APPLICATION;`,
    ``,
    `AcuityRef:`,
    `LOAD * INLINE [`,
    `AcuityLevel, AcuityName`,
    `1, Resuscitation`,
    `2, Emergent`,
    `3, Urgent`,
    `4, Less Urgent`,
    `5, Non-Urgent`,
    `];`,
    ``,
    `EdVisits:`,
    `LOAD`,
    `  VisitId,`,
    `  Department,`,
    `  AcuityLevel,`,
    `  Year,`,
    `  ArrivalTime,`,
    `  DoorToDocMinutes,`,
    `  DispositionMinutes,`,
    `  BoardingMinutes,`,
    `  LeftWithoutBeingSeen`,
    `FROM [lib://Operational/EdVisits.qvd] (qvd)`,
    `WHERE Year >= 2024;`,
  ].join("\n");

  const headerXml = buildHeaderXml({
    tableName: "EdVisits",
    creatorDoc: "ED Throughput.qvf",
    createUtcTime: "2026-05-02 16:05:47",
    noOfRecords: 96_417,
    fields: [
      { name: "VisitId", type: "INTEGER" },
      { name: "Department", type: "TEXT" },
      { name: "AcuityLevel", type: "INTEGER" },
      { name: "Year", type: "INTEGER" },
      { name: "ArrivalTime", type: "TIMESTAMP" },
      { name: "DoorToDocMinutes", type: "INTEGER" },
      { name: "DispositionMinutes", type: "INTEGER" },
      { name: "BoardingMinutes", type: "INTEGER" },
      { name: "LeftWithoutBeingSeen", type: "INTEGER" },
    ],
    calcFields: [
      {
        name: "TotalVisits",
        expression: "Count(distinct VisitId)",
        comment: "Distinct ED visits",
      },
      {
        name: "AvgDoorToDoc",
        expression: "Avg(DoorToDocMinutes)",
        comment: "Average door-to-doc minutes",
      },
      {
        name: "LwbsRate",
        expression: "Sum(LeftWithoutBeingSeen) / Count(distinct VisitId)",
        comment: "Left-without-being-seen rate",
      },
      {
        name: "FourHourCompliance",
        expression: 'Sum({<DispositionMinutes={"<=240"}>} 1) / Count(distinct VisitId)',
        comment: "Share of visits dispositioned within 4 hours (search-string set)",
      },
      {
        name: "BoardingHours",
        expression: "Sum(BoardingMinutes) / 60",
        comment: "Total boarding hours",
      },
      {
        name: "VisitsYoYDelta",
        expression:
          "Count({<Year={2026}>} distinct VisitId) - Count({<Year={2025}>} distinct VisitId)",
        comment: "Visit volume, year over year",
      },
    ],
    script,
  });

  const objects = [
    chart({
      qId: "ED-KPI-VISITS",
      qType: "kpi",
      title: "Total Visits",
      measures: [{ def: "Count(distinct VisitId)", label: "Visits", fmt: "#,##0" }],
    }),
    chart({
      qId: "ED-GAUGE-4HR",
      qType: "gauge",
      title: "4-Hour Compliance",
      measures: [
        {
          def: 'Sum({<DispositionMinutes={"<=240"}>} 1) / Count(distinct VisitId)',
          label: "Within 4 hours",
          fmt: "0.0%",
        },
      ],
    }),
    chart({
      qId: "ED-COMBO-ACUITY",
      qType: "combochart",
      title: "Volume & Door-to-Doc by Acuity",
      dims: ["AcuityLevel"],
      measures: [
        { def: "Count(distinct VisitId)", label: "Visits", fmt: "#,##0" },
        { def: "Avg(DoorToDocMinutes)", label: "Door-to-doc (min)", fmt: "#,##0" },
      ],
    }),
    chart({
      qId: "ED-LINE-BOARDING",
      qType: "linechart",
      title: "Boarding Hours Trend",
      dims: ["ArrivalTime"],
      measures: [{ def: "Sum(BoardingMinutes) / 60", label: "Boarding hours", fmt: "#,##0" }],
    }),
    chart({
      qId: "ED-EXT-FLOW",
      qType: "sn-patient-flow-sankey",
      title: "Patient Flow (custom extension)",
      dims: ["Department"],
      measures: [{ def: "Count(distinct VisitId)", label: "Visits" }],
    }),
    filterPane("ED-FILTER-ACUITY", "Acuity filter", "AcuityLevel"),
  ];

  const sheets = [
    sheet({
      qId: "ED-SH-THROUGHPUT",
      title: "ED Throughput",
      cells: [
        { name: "ED-KPI-VISITS", col: 0, row: 0, colspan: 6, rowspan: 3 },
        { name: "ED-GAUGE-4HR", col: 6, row: 0, colspan: 6, rowspan: 3 },
        { name: "ED-COMBO-ACUITY", col: 0, row: 3, colspan: 12, rowspan: 5 },
        { name: "ED-FILTER-ACUITY", col: 12, row: 0, colspan: 4, rowspan: 8 },
      ],
    }),
    sheet({
      qId: "ED-SH-BOARDING",
      title: "Boarding & Flow",
      cells: [
        { name: "ED-LINE-BOARDING", col: 0, row: 0, colspan: 12, rowspan: 4 },
        { name: "ED-EXT-FLOW", col: 0, row: 4, colspan: 12, rowspan: 5 },
      ],
    }),
  ];

  return {
    id: "ed-throughput",
    name: "ED Throughput",
    fileName: "ED Throughput.qvf",
    department: "Emergency",
    priority: "critical",
    buffer: await buildHybridQvf(
      headerXml,
      sheets.map((s, i) => ({ entryName: `sheet-${i}`, json: s })),
      objects.map((o) => ({ entryName: String(o.qInfo && (o.qInfo as { qId: string }).qId), json: o })),
    ),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// App 3 — Quality Outcomes Scorecard
// ─────────────────────────────────────────────────────────────────────────────

async function buildQualityOutcomes(): Promise<SampleQlikApp> {
  const script = [
    `QualityMeasures:`,
    `LOAD`,
    `  EncounterId,`,
    `  Facility,`,
    `  MeasurePeriod,`,
    `  Readmission30d,`,
    `  HCAHPSScore,`,
    `  CLABSICount,`,
    `  CentralLineDays,`,
    `  SepsisBundleCompliant,`,
    `  SepsisCaseFlag,`,
    `  ObservedDeaths,`,
    `  ExpectedDeaths`,
    `FROM [lib://Quality/QualityMeasures.qvd] (qvd);`,
    ``,
    `FacilityRef:`,
    `LOAD * INLINE [`,
    `Facility, FacilityName`,
    `MAIN, Main Campus`,
    `EAST, East Campus`,
    `NORTH, North Community Hospital`,
    `];`,
  ].join("\n");

  const headerXml = buildHeaderXml({
    tableName: "QualityMeasures",
    creatorDoc: "Quality Outcomes Scorecard.qvf",
    createUtcTime: "2026-04-19 11:48:02",
    noOfRecords: 52_830,
    fields: [
      { name: "EncounterId", type: "INTEGER" },
      { name: "Facility", type: "TEXT" },
      { name: "MeasurePeriod", type: "DATE" },
      { name: "Readmission30d", type: "INTEGER" },
      { name: "HCAHPSScore", type: "REAL" },
      { name: "CLABSICount", type: "INTEGER" },
      { name: "CentralLineDays", type: "INTEGER" },
      { name: "SepsisBundleCompliant", type: "INTEGER" },
      { name: "SepsisCaseFlag", type: "INTEGER" },
      { name: "ObservedDeaths", type: "INTEGER" },
      { name: "ExpectedDeaths", type: "REAL" },
    ],
    calcFields: [
      {
        name: "ReadmissionRate30d",
        expression: "Sum(Readmission30d) / Count(distinct EncounterId)",
        comment: "30-day readmission rate",
      },
      {
        name: "HCAHPSScoreAvg",
        expression: "Avg(HCAHPSScore)",
        comment: "Average HCAHPS score",
      },
      {
        name: "CLABSIper1000",
        expression: "Sum(CLABSICount) / Sum(CentralLineDays) * 1000",
        comment: "CLABSI per 1,000 central-line days",
      },
      {
        name: "SepsisBundleRate",
        expression: "Sum({<SepsisCaseFlag={1}>} SepsisBundleCompliant) / Count({<SepsisCaseFlag={1}>} distinct EncounterId)",
        comment: "Sepsis bundle compliance among sepsis cases",
      },
      {
        name: "MortalityIndex",
        expression: "Sum(ObservedDeaths) / Sum(ExpectedDeaths)",
        comment: "Observed over expected mortality (O/E)",
      },
    ],
    script,
  });

  const objects = [
    chart({
      qId: "QO-KPI-READMIT",
      qType: "kpi",
      title: "30-Day Readmission Rate",
      measures: [
        {
          def: "Sum(Readmission30d) / Count(distinct EncounterId)",
          label: "Readmission rate",
          fmt: "0.0%",
        },
      ],
    }),
    chart({
      qId: "QO-KPI-MORTALITY",
      qType: "kpi",
      title: "Mortality O/E Index",
      measures: [
        { def: "Sum(ObservedDeaths) / Sum(ExpectedDeaths)", label: "O/E index", fmt: "#,##0.00" },
      ],
    }),
    chart({
      qId: "QO-BAR-CLABSI",
      qType: "barchart",
      title: "CLABSI per 1,000 Line Days by Facility",
      dims: ["Facility"],
      measures: [
        {
          def: "Sum(CLABSICount) / Sum(CentralLineDays) * 1000",
          label: "CLABSI / 1,000 days",
          fmt: "#,##0.00",
        },
      ],
    }),
    chart({
      qId: "QO-PIE-SEPSIS",
      qType: "piechart",
      title: "Sepsis Bundle Compliance",
      dims: ["Facility"],
      measures: [
        {
          def: "Sum({<SepsisCaseFlag={1}>} SepsisBundleCompliant)",
          label: "Compliant sepsis cases",
          fmt: "#,##0",
        },
      ],
    }),
    chart({
      qId: "QO-PIVOT-SCORE",
      qType: "pivottable",
      title: "HCAHPS by Facility & Period",
      dims: ["Facility", "MeasurePeriod"],
      measures: [{ def: "Avg(HCAHPSScore)", label: "HCAHPS avg", fmt: "#,##0.0" }],
    }),
  ];

  const sheets = [
    sheet({
      qId: "QO-SH-SCORECARD",
      title: "Quality Scorecard",
      cells: [
        { name: "QO-KPI-READMIT", col: 0, row: 0, colspan: 6, rowspan: 3 },
        { name: "QO-KPI-MORTALITY", col: 6, row: 0, colspan: 6, rowspan: 3 },
        { name: "QO-BAR-CLABSI", col: 0, row: 3, colspan: 12, rowspan: 5 },
      ],
    }),
    sheet({
      qId: "QO-SH-DETAIL",
      title: "Compliance Detail",
      cells: [
        { name: "QO-PIE-SEPSIS", col: 0, row: 0, colspan: 8, rowspan: 5 },
        { name: "QO-PIVOT-SCORE", col: 8, row: 0, colspan: 8, rowspan: 5 },
      ],
    }),
  ];

  return {
    id: "quality-outcomes-scorecard",
    name: "Quality Outcomes Scorecard",
    fileName: "Quality Outcomes Scorecard.qvf",
    department: "Quality",
    priority: "normal",
    buffer: await buildHybridQvf(
      headerXml,
      sheets.map((s, i) => ({ entryName: `sheet-${i}`, json: s })),
      objects.map((o) => ({ entryName: String(o.qInfo && (o.qInfo as { qId: string }).qId), json: o })),
    ),
  };
}

/** Build all bundled sample apps (fresh buffers each call). */
export async function buildSampleQlikApps(): Promise<SampleQlikApp[]> {
  return [await buildCardiologyKpi(), await buildEdThroughput(), await buildQualityOutcomes()];
}
