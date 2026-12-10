/**
 * Task #467 — assemble the pilot evidence pack across all three source types.
 *
 * The pilot question this answers: "our estate is a mix of database-fed,
 * QVD-fed, and API-fed dashboards — show me ONE run where each shape goes
 * through the real pipeline end to end." Three synthetic (customer-neutral)
 * Qlik apps — one per estate shape — are uploaded to a RUNNING server, each
 * converted by the real worker (upload → job → conversion report → download),
 * and the estate-wide cloud-landing workbook is exported at the end:
 *
 *   1. DB-fed   (pilot-db-encounters):  LIB CONNECT TO + SQL SELECT →
 *      real Sql.Database M bound through P_<connection>_Server/_Database
 *      report parameters (re-point = edit two parameters, no query rewrite).
 *   2. QVD-fed  (pilot-qvd-labs): two QVD loads. PilotLabResults.qvd is
 *      mapped in the QVD Source Registry BEFORE upload (script creates the
 *      mapping idempotently) → real connector-bound M. PilotMicroCultures.qvd
 *      is DELIBERATELY left unmapped → honest placeholder with reason
 *      `qvd_requires_upstream_conversion`, never a silent guess.
 *   3. API-fed  (pilot-api-feeds): one REST feed inside the converting safe
 *      subset (anonymous GET, flat JSON) → real Web.Contents M; one feed
 *      with a POST verb → named blocker `rest_method_not_get` (fail-closed,
 *      flagged by name — not silently downgraded).
 *
 * A bare PilotLabResults.qvd file (real QVD wire format: XML header + opaque
 * binary tail — VizShift decodes headers, NEVER data sections) is uploaded
 * first so the landing workbook can prove its column-evidence honesty rule:
 * columns are claimed ONLY when read from a converted QVD copy's header;
 * every other row says "unknown".
 *
 * Tripwires: each converted PBIX partition must carry the exact M shape the
 * category exists to prove, and each conversion report must carry the exact
 * verdict markers (registry note, placeholder reason, REST blocker code).
 * A miss fails the build — better a red build than a confusing pilot demo.
 *
 * Usage (server must be running; dev default http://localhost:5000):
 *   npx tsx scripts/build-pilot-evidence-pack.ts
 * Optional env: PILOT_EVIDENCE_BASE_URL, PILOT_EVIDENCE_USERNAME,
 * PILOT_EVIDENCE_PASSWORD (credentials only needed when auth is enabled;
 * the dev workflow runs with AUTH_DISABLED=true).
 *
 * Rerun only deliberately (after emitter/report changes), then commit the
 * refreshed pack — job ids and hashes change every run. The registry mapping
 * for PilotLabResults.qvd persists on the server between runs; the script
 * upserts it rather than duplicating (a duplicate same-tier mapping would be
 * an ambiguity tie and the emitter would honestly refuse to bind).
 *
 * Runbook: docs/pilot-evidence.md
 */
import JSZip from "jszip";
import { createHash } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

const BASE_URL = (process.env.PILOT_EVIDENCE_BASE_URL ?? "http://localhost:5000").replace(/\/$/, "");
const USERNAME = process.env.PILOT_EVIDENCE_USERNAME;
const PASSWORD = process.env.PILOT_EVIDENCE_PASSWORD;
const PACK_DIR = join(process.cwd(), "deliverables", "pilot-evidence-pack");

const XHR_HEADERS: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };

// ── the QVD registry mapping this pack depends on ───────────────────────────

const MAPPED_QVD_PATTERN = "PilotLabResults.qvd";
const UNMAPPED_QVD_PATTERN = "PilotMicroCultures.qvd";
const REGISTRY_MAPPING = {
  filenamePattern: MAPPED_QVD_PATTERN,
  upstreamKind: "sql_server" as const,
  upstreamConfig: {
    server: "pilot-sql.example.org",
    database: "ClinicalDW",
    schema: "lab",
    table: "LabResults",
  },
};
/** The workbook object name the mapping must land as (schema.table). */
const MAPPED_TARGET_OBJECT = `${REGISTRY_MAPPING.upstreamConfig.schema}.${REGISTRY_MAPPING.upstreamConfig.table}`;
/** Row count baked into the lab QVD headers — asserted end-to-end in the workbook's column evidence. */
const LAB_QVD_RECORD_COUNT = 4821;
/**
 * Public anonymous fixture endpoint — deliberately the same one the REST
 * refresh kit uses (docs/rest-refresh-proof.md): conversion never contacts
 * it, and the converted PBIX stays genuinely refreshable in the Task #451
 * Desktop session. Everything else in the pack stays customer-neutral
 * (*.example.org hosts).
 */
const API_USERS_URL = "https://jsonplaceholder.typicode.com/users";

// ── fixture builder (same hybrid-QVF wire format as sampleQlikApps.ts) ──────

const xmlEscape = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

interface FixtureField {
  name: string;
  type: string;
}

interface PackApp {
  slug: string;
  category: "database" | "qvd" | "api";
  tableName: string;
  creatorDoc: string;
  noOfRecords: number;
  script: string;
  fields: FixtureField[];
  dims: string[];
  /** One line for MANIFEST.json / the runbook table. */
  expected: string;
  /** Verbatim fragments the PRIMARY partition's M must contain. */
  partitionMustContain: string[];
  /** Verbatim fragments the PRIMARY partition's M must NOT contain. */
  partitionMustNotContain?: string[];
  /** Verbatim markers the stored conversion report JSON must contain. */
  reportMustContain: string[];
  /** Structural per-table verdicts the stored report must carry (exact match). */
  expectTables: Array<{ tableName: string; fidelity: string; reason?: string }>;
  /** Parameter names the converted model must define (when deterministic). */
  requiredParameters?: string[];
}

function buildHeaderXml(app: {
  tableName: string;
  creatorDoc: string;
  noOfRecords: number;
  fields: FixtureField[];
  script: string;
}): string {
  const fieldsXml = app.fields
    .map(
      (f) =>
        `<QvdFieldHeader><FieldName>${xmlEscape(f.name)}</FieldName>` +
        `<NumberFormat><Type>${xmlEscape(f.type)}</Type></NumberFormat></QvdFieldHeader>`,
    )
    .join("");
  return (
    `<QvdTableHeader>` +
    `<TableName>${xmlEscape(app.tableName)}</TableName>` +
    `<CreatorDoc>${xmlEscape(app.creatorDoc)}</CreatorDoc>` +
    `<CreateUtcTime>2026-08-21 09:00:00</CreateUtcTime>` +
    `<NoOfRecords>${app.noOfRecords}</NoOfRecords>` +
    `<Fields>${fieldsXml}</Fields>` +
    `<CalcFields></CalcFields>` +
    `<Script>${xmlEscape(app.script)}</Script>` +
    `</QvdTableHeader>`
  );
}

async function buildHybridQvf(app: PackApp): Promise<Buffer> {
  const zip = new JSZip();
  const tblId = `${app.slug}-tbl`;
  zip.file(
    `objects/${tblId}.json`,
    JSON.stringify({
      qInfo: { qId: tblId, qType: "table" },
      title: `${app.tableName}`,
      qHyperCubeDef: {
        qDimensions: app.dims.map((d) => ({ qDef: { qFieldDefs: [d] } })),
        qMeasures: [],
      },
    }),
  );
  zip.file(
    `sheets/${app.slug}-sheet.json`,
    JSON.stringify({
      qInfo: { qId: `${app.slug}-sheet`, qType: "sheet" },
      qMetaDef: { title: "Pilot Evidence" },
      cells: [{ name: tblId, col: 0, row: 0, colspan: 12, rowspan: 8 }],
    }),
  );
  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return Buffer.concat([Buffer.from(buildHeaderXml(app), "utf-8"), zipBuf]);
}

/**
 * A bare .qvd in the real wire format: QvdTableHeader XML followed by an
 * opaque binary tail standing in for the symbol/index sections. The tail is
 * a repeated filler byte ON PURPOSE — VizShift reads QVD headers only and
 * never decodes data sections, so the pack must not ship anything that even
 * looks like decodable row data.
 */
const LAB_QVD_FIELDS: FixtureField[] = [
  { name: "ResultID", type: "INTEGER" },
  { name: "PatientID", type: "TEXT" },
  { name: "TestCode", type: "TEXT" },
  { name: "ResultValue", type: "REAL" },
  { name: "ResultDate", type: "DATE" },
];

function buildBareQvd(): Buffer {
  const header = buildHeaderXml({
    tableName: "LabResults",
    creatorDoc: "Lab Results Extract.qvw",
    noOfRecords: LAB_QVD_RECORD_COUNT,
    fields: LAB_QVD_FIELDS,
    script: "",
  });
  return Buffer.concat([Buffer.from(header, "utf-8"), Buffer.alloc(4096, 0x5a)]);
}

// ── the three category fixtures ──────────────────────────────────────────────

const APPS: PackApp[] = [
  {
    slug: "pilot-db-encounters",
    category: "database",
    tableName: "PilotEncounters",
    creatorDoc: "Pilot Encounters Dashboard.qvf",
    noOfRecords: 12480,
    script: [
      `LIB CONNECT TO 'PilotClinicalSQL';`,
      ``,
      `PilotEncounters:`,
      `SQL SELECT EncounterID, Ward, AdmitDate, ChargeAmount FROM dbo.PilotEncounters;`,
    ].join("\n"),
    fields: [
      { name: "EncounterID", type: "INTEGER" },
      { name: "Ward", type: "TEXT" },
      { name: "AdmitDate", type: "DATE" },
      { name: "ChargeAmount", type: "REAL" },
    ],
    dims: ["EncounterID", "Ward"],
    expected:
      "SQL SELECT converts to real Sql.Database M with table navigation (Schema dbo, Item PilotEncounters); upstream identity lands in P_PilotClinicalSQL_Server/_Database report parameters so re-pointing is a two-parameter edit, not a query rewrite. The landing workbook lists the connection as an identity_missing open question — the LIB CONNECT name carries no actual server/database strings and the workbook never invents identity it cannot verify.",
    partitionMustContain: [
      'Sql.Database(#"P_PilotClinicalSQL_Server", #"P_PilotClinicalSQL_Database")',
      'Navigation = Source{[Schema="dbo", Item="PilotEncounters"]}[Data]',
    ],
    // A downgrade to an inline-rows placeholder or file stand-in must fail here.
    partitionMustNotContain: ["Table.FromRows", "File.Contents"],
    reportMustContain: ["PilotEncounters"],
    expectTables: [{ tableName: "PilotEncounters", fidelity: "real" }],
    requiredParameters: ["P_PilotClinicalSQL_Server", "P_PilotClinicalSQL_Database"],
  },
  {
    slug: "pilot-qvd-labs",
    category: "qvd",
    tableName: "PilotLabResults",
    creatorDoc: "Pilot Lab Quality Dashboard.qvf",
    noOfRecords: LAB_QVD_RECORD_COUNT,
    script: [
      `PilotLabResults:`,
      `LOAD ResultID, PatientID, TestCode, ResultValue, ResultDate FROM [lib://Clinical/${MAPPED_QVD_PATTERN}] (qvd);`,
      ``,
      `PilotMicroCultures:`,
      `LOAD CultureID, PatientID, Organism, CollectedDate FROM [lib://Clinical/${UNMAPPED_QVD_PATTERN}] (qvd);`,
    ].join("\n"),
    fields: LAB_QVD_FIELDS,
    dims: ["TestCode", "PatientID"],
    expected:
      "Registry-mapped PilotLabResults.qvd converts to real Sql.Database M against lab.LabResults (matched by basename; provenance recorded). Deliberately unmapped PilotMicroCultures.qvd stays an honest placeholder flagged qvd_requires_upstream_conversion — the pipeline refuses to guess an upstream.",
    partitionMustContain: [
      'Sql.Database(#"',
      '[Schema="lab", Item="LabResults"]}[Data]',
    ],
    // The primary partition is the MAPPED table — if the registry lookup
    // silently missed, the placeholder's File.Contents shows up here.
    partitionMustNotContain: ["File.Contents"],
    // Stored-report vocabulary (server/conversion.ts): the emitter's note
    // string does NOT persist; the registry verdict lands as structured
    // fields — fidelity real on the table row, registryBound/matchedBy on
    // the data-source row. Markers match the compact JSON serialization.
    reportMustContain: [
      '"registryBound":true',
      '"registryMatchedBy":"basename"',
      "qvd_requires_upstream_conversion",
      "PilotMicroCultures",
    ],
    expectTables: [
      { tableName: "PilotLabResults", fidelity: "real" },
      {
        tableName: "PilotMicroCultures",
        fidelity: "placeholder",
        reason: "qvd_requires_upstream_conversion",
      },
    ],
  },
  {
    slug: "pilot-api-feeds",
    category: "api",
    tableName: "PilotDirectoryUsers",
    creatorDoc: "Pilot Directory Feed.qvf",
    noOfRecords: 10,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${API_USERS_URL};";`,
      ``,
      `PilotDirectoryUsers:`,
      `SQL SELECT "name", "username", "email" FROM JSON (wrap on) "root";`,
      ``,
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://feeds.example.org/v1/vendor-extract;method=POST;";`,
      ``,
      `PilotVendorExtract:`,
      `SQL SELECT "vendor", "amount" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "name", type: "TEXT" },
      { name: "username", type: "TEXT" },
      { name: "email", type: "TEXT" },
    ],
    dims: ["name", "username"],
    expected:
      "Anonymous-GET flat-JSON feed (safe subset) converts to real Web.Contents M with strict column projection. The POST-verb feed is refused fail-closed with the NAMED blocker rest_method_not_get — flagged for manual rebuild, never silently converted as a GET.",
    partitionMustContain: [
      'Web.Contents(#"',
      'Table.FromRecords(Source, {"name", "username", "email"})',
    ],
    partitionMustNotContain: ["File.Contents"],
    reportMustContain: ["rest_method_not_get", "PilotVendorExtract"],
    expectTables: [
      { tableName: "PilotDirectoryUsers", fidelity: "real" },
      {
        tableName: "PilotVendorExtract",
        fidelity: "manual_review",
        reason: "rest_method_not_get",
      },
    ],
  },
];

// ── pipeline plumbing (same contract as scripts/build-rest-proof-kit.ts) ────

const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

async function login(): Promise<string> {
  if (!USERNAME || !PASSWORD) return "";
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...XHR_HEADERS },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`login failed: HTTP ${res.status}`);
  const setCookies = res.headers.getSetCookie();
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

function authHeaders(cookie: string): Record<string, string> {
  const headers: Record<string, string> = { ...XHR_HEADERS };
  if (cookie) headers.cookie = cookie;
  return headers;
}

interface RegistryEntry {
  id: string;
  filenamePattern: string;
  upstreamKind: string;
  upstreamConfig: Record<string, unknown>;
  sourceDirPath?: string | null;
}

/**
 * Idempotent mapping setup. A rerun must NOT create a second entry for the
 * same basename: two same-tier matches are an ambiguity tie and the emitter
 * would (correctly) refuse to bind. Existing entry → PUT to the exact pack
 * config; missing → POST.
 */
async function ensureRegistryMapping(cookie: string): Promise<RegistryEntry> {
  const headers = authHeaders(cookie);
  const listRes = await fetch(`${BASE_URL}/api/admin/qvd-registry`, { headers });
  if (!listRes.ok) throw new Error(`registry list failed: HTTP ${listRes.status}`);
  const { entries } = (await listRes.json()) as { entries: RegistryEntry[] };

  const conflicting = entries.filter((e) => e.filenamePattern === UNMAPPED_QVD_PATTERN);
  if (conflicting.length > 0) {
    throw new Error(
      `${UNMAPPED_QVD_PATTERN} is mapped in the QVD Source Registry (entry ${conflicting[0].id}). ` +
        `This pack's unmapped-placeholder case needs it UNMAPPED — delete that entry and rerun.`,
    );
  }

  const existing = entries.filter((e) => e.filenamePattern === MAPPED_QVD_PATTERN);
  if (existing.length > 1) {
    throw new Error(
      `${existing.length} registry entries share the pattern ${MAPPED_QVD_PATTERN} — a same-tier tie ` +
        `binds nothing. Delete the extras (ids: ${existing.map((e) => e.id).join(", ")}) and rerun.`,
    );
  }

  const jsonHeaders = { ...headers, "Content-Type": "application/json" };
  if (existing.length === 1) {
    const res = await fetch(`${BASE_URL}/api/admin/qvd-registry/${existing[0].id}`, {
      method: "PUT",
      headers: jsonHeaders,
      body: JSON.stringify(REGISTRY_MAPPING),
    });
    if (!res.ok)
      throw new Error(`registry update failed: HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const { entry } = (await res.json()) as { entry: RegistryEntry };
    return entry;
  }
  const res = await fetch(`${BASE_URL}/api/admin/qvd-registry`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(REGISTRY_MAPPING),
  });
  if (!res.ok)
    throw new Error(`registry create failed: HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { entry } = (await res.json()) as { entry: RegistryEntry };
  return entry;
}

interface CompletedJob {
  jobId: string;
  status: string;
  job: Record<string, unknown>;
}

async function uploadAndWait(
  fileName: string,
  bytes: Buffer,
  cookie: string,
): Promise<CompletedJob> {
  const headers = authHeaders(cookie);
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)]), fileName);
  const up = await fetch(`${BASE_URL}/api/upload`, { method: "POST", headers, body: form });
  if (!up.ok)
    throw new Error(`${fileName}: upload failed HTTP ${up.status}: ${(await up.text()).slice(0, 300)}`);
  const upBody = (await up.json()) as { id?: string; jobId?: string };
  const jobId = upBody.id ?? upBody.jobId;
  if (!jobId) throw new Error(`${fileName}: upload response had no job id`);

  const deadline = Date.now() + 180_000;
  let status = "";
  let job: Record<string, unknown> = {};
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const jr = await fetch(`${BASE_URL}/api/jobs/${jobId}`, { headers });
    if (!jr.ok) continue;
    job = (await jr.json()) as Record<string, unknown>;
    status = String(job.status ?? "");
    if (status === "failed")
      throw new Error(`${fileName}: job failed: ${String(job.errorMessage ?? "(no message)")}`);
    if (status === "completed" || status === "completed_unverified") break;
  }
  if (status !== "completed" && status !== "completed_unverified")
    throw new Error(`${fileName}: job ${jobId} did not complete in time (last status: ${status || "unknown"})`);
  return { jobId, status, job };
}

async function downloadPbix(jobId: string, cookie: string): Promise<Buffer> {
  const dl = await fetch(`${BASE_URL}/api/download/${jobId}`, { headers: authHeaders(cookie) });
  if (!dl.ok) throw new Error(`download ${jobId} failed HTTP ${dl.status}`);
  return Buffer.from(await dl.arrayBuffer());
}

interface ExtractedM {
  parameters: Array<{ name: string; expression: string }>;
  tableName: string;
  partitionM: string;
}

/** Pull the primary table's partition M + the model parameters out of the PBIX. */
async function extractM(app: PackApp, pbix: Buffer): Promise<ExtractedM> {
  const zip = await JSZip.loadAsync(pbix);
  const dmsFile = zip.file("DataModelSchema");
  if (!dmsFile) throw new Error(`${app.slug}: PBIX has no DataModelSchema member`);
  const dms = JSON.parse(await dmsFile.async("string")) as {
    model: {
      expressions?: Array<{ name: string; expression: string | string[] }>;
      tables: Array<{
        name: string;
        partitions?: Array<{ source?: { type?: string; expression?: string | string[] } }>;
      }>;
    };
  };
  const table = dms.model.tables.find((t) => t.name === app.tableName);
  if (!table) throw new Error(`${app.slug}: table ${app.tableName} missing from model`);
  const expr = table.partitions?.[0]?.source?.expression;
  const partitionM = Array.isArray(expr) ? expr.join("\n") : String(expr ?? "");

  for (const fragment of app.partitionMustContain) {
    if (!partitionM.includes(fragment)) {
      throw new Error(
        `${app.slug}: primary partition is missing expected fragment ${JSON.stringify(fragment)} — emitter downgraded what this pack proves?\n${partitionM}`,
      );
    }
  }
  for (const fragment of app.partitionMustNotContain ?? []) {
    if (partitionM.includes(fragment)) {
      throw new Error(
        `${app.slug}: primary partition contains forbidden fragment ${JSON.stringify(fragment)} — emitter downgraded to a placeholder?\n${partitionM}`,
      );
    }
  }

  const parameters = (dms.model.expressions ?? []).map((e) => ({
    name: e.name,
    expression: Array.isArray(e.expression) ? e.expression.join("\n") : e.expression,
  }));
  for (const required of app.requiredParameters ?? []) {
    if (!parameters.some((p) => p.name === required)) {
      throw new Error(
        `${app.slug}: converted model is missing required parameter ${required} (found: ${parameters.map((p) => p.name).join(", ") || "none"})`,
      );
    }
  }
  return { parameters, tableName: table.name, partitionM };
}

/**
 * Defensive per-table/per-source summary of a stored conversion report.
 * Shapes here follow server/conversion.ts (mFidelity.tables / dataSources);
 * anything absent is recorded as absent, never invented.
 */
function summarizeReport(report: unknown): {
  tables: Array<Record<string, unknown>>;
  dataSources: Array<Record<string, unknown>>;
} {
  const r = (report ?? {}) as {
    mFidelity?: {
      tables?: Array<Record<string, unknown>>;
      dataSources?: Array<Record<string, unknown>>;
    };
  };
  const pick = (row: Record<string, unknown>, keys: string[]) =>
    Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
  return {
    tables: (r.mFidelity?.tables ?? []).map((t) =>
      pick(t, ["tableName", "fidelity", "sourceKind", "provenance", "qvdBasename", "reason"]),
    ),
    dataSources: (r.mFidelity?.dataSources ?? []).map((d) =>
      pick(d, [
        "name",
        "type",
        "kind",
        "connectionName",
        "sourceTable",
        "schema",
        "filePath",
        "upstreamKind",
        "registryBound",
        "registryMatchedBy",
        "parameterNames",
        "requiresManualCompletion",
        "reason",
        "server",
        "database",
        "table",
      ]),
    ),
  };
}

function assertReportMarkers(slug: string, report: unknown, markers: string[]): void {
  const text = JSON.stringify(report ?? {});
  for (const marker of markers) {
    if (!text.includes(marker)) {
      throw new Error(
        `${slug}: stored conversion report is missing expected marker ${JSON.stringify(marker)} — the per-table verdict this pack proves is gone.`,
      );
    }
  }
}

/**
 * Structural (not substring) verdicts: each expected table must exist in the
 * stored report with EXACTLY the expected fidelity — and reason, when one is
 * expected. This is the tripwire that catches a silent downgrade that still
 * happens to contain the right marker strings somewhere in the JSON.
 */
function assertTableVerdicts(
  slug: string,
  summary: ReturnType<typeof summarizeReport>,
  expected: Array<{ tableName: string; fidelity: string; reason?: string }>,
): void {
  for (const exp of expected) {
    const row = summary.tables.find((t) => t.tableName === exp.tableName);
    if (!row)
      throw new Error(
        `${slug}: stored report has no per-table verdict for ${exp.tableName} — tables present: ${
          summary.tables.map((t) => String(t.tableName)).join(", ") || "none"
        }`,
      );
    if (row.fidelity !== exp.fidelity)
      throw new Error(
        `${slug}: table ${exp.tableName} fidelity is ${JSON.stringify(row.fidelity)}, expected ${JSON.stringify(exp.fidelity)}`,
      );
    if (exp.reason !== undefined && row.reason !== exp.reason)
      throw new Error(
        `${slug}: table ${exp.tableName} reason is ${JSON.stringify(row.reason)}, expected ${JSON.stringify(exp.reason)}`,
      );
  }
}

// ── landing workbook capture ─────────────────────────────────────────────────

interface LandingItemLike {
  object?: string;
  apps?: Array<{ id: string; name: string }>;
  landingTarget?: { suggested?: string; basis?: string; note?: string };
  columnEvidence?: {
    status?: string;
    note?: string;
    recordCount?: number;
    sourceQvd?: string;
    columns?: Array<{ name: string }>;
  };
  [k: string]: unknown;
}

interface WorkbookLike {
  generatedAt?: string;
  basis?: unknown;
  landingOrder?: LandingItemLike[];
  alreadyCloud?: LandingItemLike[];
  openQuestions?: Array<Record<string, unknown>>;
  apps?: Array<{ id: string; name: string; sources?: unknown; qvdInventory?: unknown }>;
  bronzeContract?: unknown;
}

async function captureLandingWorkbook(
  cookie: string,
  jobIds: string[],
): Promise<{ workbook: WorkbookLike; pilotRows: Record<string, unknown> }> {
  const headers = authHeaders(cookie);
  const jsonRes = await fetch(`${BASE_URL}/api/landing-requirements`, { headers });
  if (!jsonRes.ok) throw new Error(`landing-requirements JSON failed: HTTP ${jsonRes.status}`);
  const workbook = (await jsonRes.json()) as WorkbookLike;

  for (const [format, file] of [
    ["csv", "landing-requirements.csv"],
    ["xlsx", "landing-requirements.xlsx"],
  ] as const) {
    const res = await fetch(`${BASE_URL}/api/landing-requirements?format=${format}`, { headers });
    if (!res.ok) throw new Error(`landing-requirements ${format} failed: HTTP ${res.status}`);
    writeFileSync(join(PACK_DIR, "workbook", file), Buffer.from(await res.arrayBuffer()));
  }
  writeFileSync(
    join(PACK_DIR, "workbook", "landing-requirements.json"),
    JSON.stringify(workbook, null, 2) + "\n",
  );

  // The workbook is an ESTATE-wide export (every analyzed app on the server,
  // sample apps included) — that is its job. The pilot extract below filters
  // the rows that belong to this pack's four jobs so the runbook can quote
  // them without hunting.
  const idSet = new Set(jobIds);
  const touchesPack = (item: { apps?: Array<{ id: string }> }): boolean =>
    (item.apps ?? []).some((a) => idSet.has(a.id));

  const pilotRows = {
    note: "Rows from the estate-wide landing workbook that belong to the pilot evidence pack's jobs.",
    packJobIds: jobIds,
    landingOrder: (workbook.landingOrder ?? []).filter(touchesPack),
    alreadyCloud: (workbook.alreadyCloud ?? []).filter(touchesPack),
    openQuestions: (workbook.openQuestions ?? []).filter((q) =>
      touchesPack(q as { apps?: Array<{ id: string }> }),
    ),
    apps: (workbook.apps ?? []).filter((a) => idSet.has(a.id)),
  };
  writeFileSync(
    join(PACK_DIR, "workbook", "pilot-rows.json"),
    JSON.stringify(pilotRows, null, 2) + "\n",
  );
  return { workbook, pilotRows: pilotRows as unknown as Record<string, unknown> };
}

/** Hard checks on the workbook rows this pack exists to demonstrate. */
function assertWorkbookEvidence(pilotRows: {
  landingOrder: LandingItemLike[];
  openQuestions: Array<Record<string, unknown>>;
  apps: Array<{ id: string }>;
}, appJobIds: string[]): {
  labResultsRow: LandingItemLike;
  identityQuestion: Record<string, unknown>;
  microCulturesQuestions: Array<Record<string, unknown>>;
  blockerQuestion: Record<string, unknown>;
  pathQuestion: Record<string, unknown>;
} {
  const labResultsRow = pilotRows.landingOrder.find(
    (i) => i.object === MAPPED_TARGET_OBJECT,
  );
  if (!labResultsRow)
    throw new Error(
      `workbook: no must-land row with object exactly ${JSON.stringify(MAPPED_TARGET_OBJECT)} (the registry-mapped target)`,
    );
  if (labResultsRow.landingTarget?.suggested !== MAPPED_TARGET_OBJECT)
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} suggested landing table is ${JSON.stringify(labResultsRow.landingTarget?.suggested)}, expected ${JSON.stringify(MAPPED_TARGET_OBJECT)}`,
    );
  if (labResultsRow.landingTarget?.basis !== "source_table")
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} landing-target basis is ${JSON.stringify(labResultsRow.landingTarget?.basis)}, expected "source_table" (named basis from the registry mapping)`,
    );
  if (labResultsRow.columnEvidence?.status !== "from_qvd_header")
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} column evidence is ${JSON.stringify(labResultsRow.columnEvidence?.status)}, expected "from_qvd_header" (the uploaded ${MAPPED_QVD_PATTERN} copy's decoded header)`,
    );
  const expectedColumns = LAB_QVD_FIELDS.map((f) => f.name);
  const actualColumns = (labResultsRow.columnEvidence?.columns ?? []).map((c) => c.name);
  if (JSON.stringify(actualColumns) !== JSON.stringify(expectedColumns))
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} column names are [${actualColumns.join(", ")}], expected the fixture header's [${expectedColumns.join(", ")}]`,
    );
  if (labResultsRow.columnEvidence?.recordCount !== LAB_QVD_RECORD_COUNT)
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} record count is ${JSON.stringify(labResultsRow.columnEvidence?.recordCount)}, expected the fixture header's ${LAB_QVD_RECORD_COUNT}`,
    );
  if (labResultsRow.columnEvidence?.sourceQvd !== MAPPED_QVD_PATTERN)
    throw new Error(
      `workbook: ${MAPPED_TARGET_OBJECT} column evidence cites ${JSON.stringify(labResultsRow.columnEvidence?.sourceQvd)}, expected ${JSON.stringify(MAPPED_QVD_PATTERN)}`,
    );

  // The DB-fed app converts to real M, but its LIB CONNECT name carries no
  // actual server/database strings — the workbook must surface that as an
  // identity_missing open question pointing at the report parameters, NOT
  // invent a must-land row for a server it cannot verify.
  const questionsOf = (type: string) =>
    pilotRows.openQuestions.filter((q) => q.type === type);
  const identityQuestion = questionsOf("identity_missing").find(
    (q) => q.object === "PilotClinicalSQL",
  );
  if (!identityQuestion)
    throw new Error(
      "workbook: DB-fed PilotClinicalSQL raised no identity_missing open question — either the unknown got dropped or the workbook invented identity it cannot know",
    );
  if (!String(identityQuestion.detail ?? "").includes("P_PilotClinicalSQL_Server"))
    throw new Error(
      "workbook: the identity_missing question does not point at the P_PilotClinicalSQL_Server report parameter",
    );

  const microCulturesQuestions = questionsOf("unmapped_qvd").filter(
    (q) => q.object === UNMAPPED_QVD_PATTERN,
  );
  if (microCulturesQuestions.length === 0)
    throw new Error(
      `workbook: the deliberately unmapped ${UNMAPPED_QVD_PATTERN} raised no unmapped_qvd open question — the unknown got dropped instead of surfaced`,
    );

  const blockerQuestion = questionsOf("manual_review").find(
    (q) =>
      q.object === "PilotVendorExtract" &&
      String(q.detail ?? "").includes("rest_method_not_get"),
  );
  if (!blockerQuestion)
    throw new Error(
      "workbook: the blocked REST feed raised no manual_review open question for PilotVendorExtract naming rest_method_not_get",
    );

  // The safe API feed converts, but where it lives (public vs intranet) is a
  // decision only the ops team can make — the workbook must ask, not assume.
  const pathQuestion = questionsOf("path_unclear").find(
    (q) => q.object === API_USERS_URL,
  );
  if (!pathQuestion)
    throw new Error(
      `workbook: the converted API feed raised no path_unclear open question for ${API_USERS_URL} — the public-vs-intranet decision got assumed instead of asked`,
    );

  for (const jobId of appJobIds) {
    if (!pilotRows.apps.some((a) => a.id === jobId))
      throw new Error(`workbook: analyzed-apps section is missing pack job ${jobId}`);
  }
  return {
    labResultsRow,
    identityQuestion,
    microCulturesQuestions,
    blockerQuestion,
    pathQuestion,
  };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`building pilot evidence pack against ${BASE_URL}`);
  const cookie = await login();

  for (const sub of ["fixtures", "pbix", "reports", "workbook"]) {
    mkdirSync(join(PACK_DIR, sub), { recursive: true });
  }

  const registryEntry = await ensureRegistryMapping(cookie);
  console.log(
    `  registry mapping: ${registryEntry.filenamePattern} → ${REGISTRY_MAPPING.upstreamKind} ` +
      `${REGISTRY_MAPPING.upstreamConfig.schema}.${REGISTRY_MAPPING.upstreamConfig.table} (entry ${registryEntry.id})`,
  );

  // 1) The bare QVD copy FIRST, so the landing workbook's column evidence
  //    can come from a decoded header (metadata only — the binary tail is
  //    an opaque filler VizShift never reads).
  const bareQvd = buildBareQvd();
  writeFileSync(join(PACK_DIR, "fixtures", MAPPED_QVD_PATTERN), bareQvd);
  const qvdCopyJob = await uploadAndWait(MAPPED_QVD_PATTERN, bareQvd, cookie);
  writeFileSync(
    join(PACK_DIR, "reports", "PilotLabResults.qvd.report.json"),
    JSON.stringify(qvdCopyJob.job, null, 2) + "\n",
  );
  // The copy's own conversion must registry-bind (structurally, not by
  // marker strings): its table verdict real, its data source bound to the
  // mapped schema.table.
  const copyReport = (qvdCopyJob.job as { conversionReport?: unknown }).conversionReport;
  if (!copyReport)
    throw new Error(
      `${MAPPED_QVD_PATTERN}: completed copy job ${qvdCopyJob.jobId} has no stored conversionReport`,
    );
  const copySummary = summarizeReport(copyReport);
  assertTableVerdicts(MAPPED_QVD_PATTERN, copySummary, [
    { tableName: REGISTRY_MAPPING.upstreamConfig.table, fidelity: "real" },
  ]);
  const copyBinding = copySummary.dataSources.find(
    (d) =>
      d.registryBound === true &&
      d.schema === REGISTRY_MAPPING.upstreamConfig.schema &&
      d.sourceTable === REGISTRY_MAPPING.upstreamConfig.table,
  );
  if (!copyBinding)
    throw new Error(
      `${MAPPED_QVD_PATTERN}: the copy's own conversion did not registry-bind to ${MAPPED_TARGET_OBJECT} — dataSources: ${JSON.stringify(copySummary.dataSources)}`,
    );
  console.log(`  ${MAPPED_QVD_PATTERN}: job ${qvdCopyJob.jobId} ${qvdCopyJob.status} ✓`);

  // 2) The three category apps through the real pipeline.
  const manifestJobs: Array<Record<string, unknown>> = [
    {
      slug: "PilotLabResults.qvd",
      category: "qvd-copy",
      jobId: qvdCopyJob.jobId,
      status: qvdCopyJob.status,
      qvdSha256: sha256(bareQvd),
      expected:
        "Bare QVD copy in real wire format (XML header + opaque binary tail). Header decoded for column evidence; data sections never read. Registry-mapped, so its own conversion also binds to lab.LabResults.",
      observed: copySummary,
    },
  ];
  const appJobIds: string[] = [];

  for (const app of APPS) {
    const qvf = await buildHybridQvf(app);
    const done = await uploadAndWait(`${app.slug}.qvf`, qvf, cookie);
    const report = (done.job as { conversionReport?: unknown }).conversionReport;
    if (!report)
      throw new Error(`${app.slug}: completed job ${done.jobId} has no stored conversionReport`);
    assertReportMarkers(app.slug, report, app.reportMustContain);
    const observed = summarizeReport(report);
    assertTableVerdicts(app.slug, observed, app.expectTables);

    const pbix = await downloadPbix(done.jobId, cookie);
    const m = await extractM(app, pbix);

    writeFileSync(join(PACK_DIR, "fixtures", `${app.slug}.qvf`), qvf);
    writeFileSync(join(PACK_DIR, "pbix", `${app.slug}.pbix`), pbix);
    writeFileSync(
      join(PACK_DIR, "reports", `${app.slug}.report.json`),
      JSON.stringify(done.job, null, 2) + "\n",
    );

    appJobIds.push(done.jobId);
    manifestJobs.push({
      slug: app.slug,
      category: app.category,
      table: app.tableName,
      jobId: done.jobId,
      status: done.status,
      qvfSha256: sha256(qvf),
      pbixSha256: sha256(pbix),
      parameters: m.parameters.map((p) => p.name),
      expected: app.expected,
      observed,
    });
    console.log(`  ${app.slug}: job ${done.jobId} ${done.status} → pbix ${pbix.length}B ✓`);
  }

  // 3) The estate-wide landing workbook, captured once after all jobs.
  const allJobIds = [qvdCopyJob.jobId, ...appJobIds];
  const { workbook, pilotRows } = await captureLandingWorkbook(cookie, allJobIds);
  const evidence = assertWorkbookEvidence(
    pilotRows as unknown as {
      landingOrder: LandingItemLike[];
      openQuestions: Array<Record<string, unknown>>;
      apps: Array<{ id: string }>;
    },
    appJobIds,
  );
  console.log(
    `  landing workbook: ${workbook.landingOrder?.length ?? 0} must-land rows estate-wide; ` +
      `${MAPPED_TARGET_OBJECT} columns ${evidence.labResultsRow.columnEvidence?.columns?.length ?? 0} (from_qvd_header); ` +
      `identity_missing + unmapped_qvd + manual_review + path_unclear all pinned ✓`,
  );

  writeFileSync(
    join(PACK_DIR, "MANIFEST.json"),
    JSON.stringify(
      {
        task: "#467 pilot evidence pack — database-fed, QVD-fed, and API-fed sources through the real pipeline",
        generatedAt: new Date().toISOString(),
        baseUrl: BASE_URL,
        runbook: "docs/pilot-evidence.md",
        registryMapping: {
          entryId: registryEntry.id,
          filenamePattern: REGISTRY_MAPPING.filenamePattern,
          upstreamKind: REGISTRY_MAPPING.upstreamKind,
          upstreamConfig: REGISTRY_MAPPING.upstreamConfig,
          deliberatelyUnmapped: UNMAPPED_QVD_PATTERN,
        },
        jobs: manifestJobs,
        workbookEvidence: {
          labResults: {
            object: evidence.labResultsRow.object,
            landingTarget: evidence.labResultsRow.landingTarget,
            columnEvidence: {
              status: evidence.labResultsRow.columnEvidence?.status,
              recordCount: evidence.labResultsRow.columnEvidence?.recordCount,
              sourceQvd: evidence.labResultsRow.columnEvidence?.sourceQvd,
              columns: evidence.labResultsRow.columnEvidence?.columns,
            },
          },
          dbIdentityQuestion: {
            type: "identity_missing",
            object: evidence.identityQuestion.object,
            detail: evidence.identityQuestion.detail,
          },
          microCulturesOpenQuestions: evidence.microCulturesQuestions,
          restBlockerQuestion: evidence.blockerQuestion,
          apiPathQuestion: {
            type: "path_unclear",
            object: evidence.pathQuestion.object,
            detail: evidence.pathQuestion.detail,
          },
        },
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`pack written to ${PACK_DIR}`);
}

main().catch((err) => {
  console.error(String(err instanceof Error ? (err.stack ?? err.message) : err));
  process.exit(1);
});
