/**
 * Task #446 — build the REST refresh-proof kit.
 * Task #458 — sixth app: offset-paginated feed, so a converted PBIX carries
 * the real List.Generate paging loop (previously verified in emitted query
 * text only).
 * Task #459 — seventh app: page-number-paginated feed (page counter +1 per
 * request, size pair riding every request), closing the symmetric gap so
 * BOTH auto-converted paging styles travel inside real converted .pbix files.
 * Task #460 — partitionMustContain tripwires for ALL kits (not just the
 * paginated ones), so a strict/UseNull/CSV/rename downgrade fails the kit
 * build here instead of surfacing mid-session in Power BI Desktop.
 * Task #463 — eighth app: page-number-paginated feed with NO size pair in
 * the connection, so the emitted loop has no PageSize binding at all and the
 * FEED's own default page size drives the loop — plus partitionMustNotContain,
 * the absence-asserting counterpart to partitionMustContain.
 *
 * Generates eight tiny single-table Qlik apps (hybrid QVF: QvdTableHeader XML
 * head + zip tail, same wire format as server/demo/sampleQlikApps.ts) whose
 * load scripts use the Qlik REST connector (`CUSTOM CONNECT TO
 * "Provider=QvRestConnector;…"`) against stable public endpoints, runs each
 * through the REAL conversion pipeline of a running server (upload → job →
 * download), and assembles the Power BI Desktop verification kit under
 * deliverables/rest-refresh-proof-kit/:
 *
 *   fixtures/<slug>.qvf   — the synthetic Qlik app that was uploaded
 *   pbix/<slug>.pbix      — the converted artifact, byte-for-byte as downloaded
 *   pbit/<slug>.pbit      — identical bytes under a template extension
 *                           (the legacy writer emits a DataModelSchema-style
 *                           container, i.e. template-shaped; if Desktop
 *                           refuses the .pbix, the .pbit is the next rung)
 *   paste-m/<slug>.m      — the parameter + query M extracted from the
 *                           downloaded PBIX, for the Blank-Query fallback
 *   MANIFEST.json         — job ids, sha256 hashes, per-kit expectations
 *
 * One table per app on purpose: sibling load-script tables are emitted as
 * empty typed placeholders in the PBIX (Task #57), so only the primary table
 * carries the real connector-bound partition.
 *
 * Usage (server must be running; dev default http://localhost:5000):
 *   npx tsx scripts/build-rest-proof-kit.ts
 * Optional env: REST_PROOF_BASE_URL, REST_PROOF_USERNAME, REST_PROOF_PASSWORD
 * (credentials only needed when auth is enabled; the dev workflow runs with
 * AUTH_DISABLED=true).
 *
 * Rerun only deliberately (after emitter changes), then commit the refreshed
 * kit — job ids and hashes change every run. Runbook:
 * docs/rest-refresh-proof.md
 */
import JSZip from "jszip";
import { createHash } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

const BASE_URL = (process.env.REST_PROOF_BASE_URL ?? "http://localhost:5000").replace(/\/$/, "");
const USERNAME = process.env.REST_PROOF_USERNAME;
const PASSWORD = process.env.REST_PROOF_PASSWORD;
const KIT_DIR = join(process.cwd(), "deliverables", "rest-refresh-proof-kit");

const XHR_HEADERS: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };

// ── fixture builder (mirrors server/demo/sampleQlikApps.ts) ─────────────────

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

interface KitApp {
  slug: string;
  tableName: string;
  creatorDoc: string;
  noOfRecords: number;
  script: string;
  fields: FixtureField[];
  /** Sheet-table dimensions (Qlik field names). */
  dims: string[];
  /** One line for MANIFEST.json / the runbook table. */
  expected: string;
  /**
   * Tasks #458/#460 — verbatim fragments the primary partition's M must
   * contain (same tripwire style as the global Web.Contents check), pinning
   * the exact shape each kit exists to prove: the List.Generate paging loop,
   * UseNull vs strict Table.FromRecords (a strict fragment's closing paren
   * asserts NO MissingField.UseNull flag), spaced-alias rename steps, and the
   * Csv.Document branch. Wording mirrors server/services/restLoad.test.ts.
   */
  partitionMustContain?: string[];
  /**
   * Task #463 — verbatim fragments the primary partition's M must NOT
   * contain. Some kits exist to prove an ABSENCE (e.g. no PageSize binding
   * when the connection sets no size pair); presence fragments alone cannot
   * pin that, so a hit here fails the build exactly like a missing
   * partitionMustContain fragment.
   */
  partitionMustNotContain?: string[];
}

function buildHeaderXml(app: KitApp): string {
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

async function buildHybridQvf(app: KitApp): Promise<Buffer> {
  const zip = new JSZip();
  const tblId = `${app.slug}-tbl`;
  zip.file(
    `objects/${tblId}.json`,
    JSON.stringify({
      qInfo: { qId: tblId, qType: "table" },
      title: `${app.tableName} feed`,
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
      qMetaDef: { title: "REST Feed Proof" },
      cells: [{ name: tblId, col: 0, row: 0, colspan: 12, rowspan: 8 }],
    }),
  );
  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return Buffer.concat([Buffer.from(buildHeaderXml(app), "utf-8"), zipBuf]);
}

// ── the eight checks ─────────────────────────────────────────────────────────

const URLS = {
  users: "https://jsonplaceholder.typicode.com/users",
  user1: "https://jsonplaceholder.typicode.com/users/1",
  movies: "https://raw.githubusercontent.com/vega/vega-datasets/main/data/movies.json",
  gdp: "https://raw.githubusercontent.com/datasets/gdp/master/data/gdp.csv",
  posts: "https://jsonplaceholder.typicode.com/posts",
};

const APPS: KitApp[] = [
  {
    slug: "rest-users-usenull",
    tableName: "RestUsers",
    creatorDoc: "REST Users Feed.qvf",
    noOfRecords: 10,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.users};addMissingAsNull=true;";`,
      ``,
      `RestUsers:`,
      `SQL SELECT "name", "username", "email", "capital_city" AS "Capital City" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "name", type: "TEXT" },
      { name: "username", type: "TEXT" },
      { name: "email", type: "TEXT" },
      { name: "Capital City", type: "TEXT" },
    ],
    dims: ["name", "username", "email"],
    expected:
      "Refresh SUCCEEDS: 10 rows; Capital_City column present and entirely null (UseNull null-fills the missing field).",
    // UseNull mode: addMissingAsNull=true must carry into Table.FromRecords
    // (mirrors restLoad.test.ts "addMissingAsNull=true … MissingField.UseNull"),
    // and the spaced Qlik alias must be applied as a rename step.
    partitionMustContain: [
      'Table.FromRecords(Source, {"name", "username", "email", "capital_city"}, MissingField.UseNull)',
      'Table.RenameColumns(Selected, {{"capital_city", "Capital City"}})',
    ],
  },
  {
    slug: "rest-user-single",
    tableName: "RestUserSingle",
    creatorDoc: "REST Single Record.qvf",
    noOfRecords: 1,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.user1};";`,
      ``,
      `RestUserSingle:`,
      `SQL SELECT "name", "email", "website" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "name", type: "TEXT" },
      { name: "email", type: "TEXT" },
      { name: "website", type: "TEXT" },
    ],
    dims: ["name", "email"],
    expected:
      "Refresh SUCCEEDS: exactly 1 row (single JSON record exercises the Table.FromRecords({Source}) branch).",
    // Strict mode on BOTH branches — each closing paren right after the
    // column list asserts NO MissingField.UseNull flag. The single-record
    // {Source} branch is the one this kit actually executes in Desktop.
    partitionMustContain: [
      'Table.FromRecords(Source, {"name", "email", "website"})',
      'Table.FromRecords({Source}, {"name", "email", "website"})',
    ],
  },
  {
    slug: "rest-movies-spaced",
    tableName: "RestMovies",
    creatorDoc: "REST Movies Catalog.qvf",
    noOfRecords: 3201,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.movies};";`,
      ``,
      `RestMovies:`,
      `SQL SELECT "Title" AS "Movie Title", "Major Genre" AS Genre, "IMDB Rating", "US Gross" AS GrossUS FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "Movie Title", type: "TEXT" },
      { name: "Genre", type: "TEXT" },
      { name: "IMDB Rating", type: "REAL" },
      { name: "GrossUS", type: "REAL" },
    ],
    dims: ["Movie Title", "Genre"],
    expected:
      "Refresh SUCCEEDS: 3201 rows; spaced JSON keys renamed (Title→Movie Title, Major Genre→Genre, US Gross→GrossUS) and IMDB Rating kept spaced; some ratings blank (nulls in the feed).",
    // Strict projection over the REAL spaced JSON keys (closing paren = no
    // UseNull; intact keys = no bare-token truncation), then the spaced-alias
    // rename steps (mirrors restLoad.test.ts "quoted source AS quoted alias").
    partitionMustContain: [
      'Table.FromRecords(Source, {"Title", "Major Genre", "IMDB Rating", "US Gross"})',
      'Table.RenameColumns(Selected, {{"Title", "Movie Title"}, {"Major Genre", "Genre"}, {"US Gross", "GrossUS"}})',
    ],
  },
  {
    slug: "rest-gdp-csv",
    tableName: "RestGdpCsv",
    creatorDoc: "REST GDP CSV.qvf",
    noOfRecords: 13978,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.gdp};responseType=csv;";`,
      ``,
      `RestGdpCsv:`,
      `SQL SELECT "Country Name" AS Country, "Country Code" AS CountryCode, "Year", "Value" FROM CSV (header on, delimiter ",") "CSV_source";`,
    ].join("\n"),
    fields: [
      { name: "Country", type: "TEXT" },
      { name: "CountryCode", type: "TEXT" },
      { name: "Year", type: "INTEGER" },
      { name: "Value", type: "REAL" },
    ],
    dims: ["Country", "Year"],
    expected:
      "Refresh SUCCEEDS: ≈13,978 rows (dataset may drift slightly); spaced CSV headers renamed (Country Name→Country, Country Code→CountryCode); Year/Value load as numbers.",
    // CSV branch: Csv.Document over the live parameterized call + header
    // promotion, strict projection (closing paren = no UseNull — the CSV path
    // once drifted from the JSON path's mode), spaced-header rename steps.
    partitionMustContain: [
      'Csv.Document(Web.Contents(#"',
      "Table.PromoteHeaders(",
      'Table.SelectColumns(Promoted, {"Country Name", "Country Code", "Year", "Value"})',
      'Table.RenameColumns(Selected, {{"Country Name", "Country"}, {"Country Code", "CountryCode"}})',
    ],
  },
  {
    slug: "rest-strict-missing",
    tableName: "RestStrictMissing",
    creatorDoc: "REST Strict Contract Check.qvf",
    noOfRecords: 10,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.users};";`,
      ``,
      `RestStrictMissing:`,
      `SQL SELECT "name", "capital_city" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "name", type: "TEXT" },
      { name: "capital_city", type: "TEXT" },
    ],
    dims: ["name"],
    expected:
      "Refresh MUST FAIL loudly with an Expression.Error naming capital_city (strict mode: no addMissingAsNull in the Qlik connection). Record the exact error text.",
    // The loud failure only happens if the projection stays strict: closing
    // paren right after the column list asserts NO MissingField.UseNull
    // (mirrors restLoad.test.ts "addMissingAsNull absent → strict FromRecords").
    partitionMustContain: ['Table.FromRecords(Source, {"name", "capital_city"})'],
  },
  {
    // Task #458 — offset pagination with a deterministic stop: /posts has
    // exactly 100 records and returns [] for _start=100, so the loop makes
    // 4 full pages of 25 and terminates on the empty 5th request.
    slug: "rest-posts-paged",
    tableName: "RestPostsPaged",
    creatorDoc: "REST Paged Posts.qvf",
    noOfRecords: 100,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.posts};PaginationType=offset;paginationStartParameterName=_start;paginationCountParameterName=_limit;paginationCountInitialValue=25;";`,
      ``,
      `RestPostsPaged:`,
      `SQL SELECT "userId", "id", "title" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "userId", type: "INTEGER" },
      { name: "id", type: "INTEGER" },
      { name: "title", type: "TEXT" },
    ],
    dims: ["userId", "title"],
    expected:
      "Refresh SUCCEEDS: exactly 100 rows assembled by the List.Generate paging loop — 4 pages of 25 via _start/_limit, then an empty 5th page stops the loop. 25 rows (loop never advanced) or >100 rows (no stop) are bugs.",
    // Loop-shape tripwires mirroring restLoad.test.ts "offset style — real
    // List.Generate loop" (adapted to _start/_limit/25). Strict mode: the
    // closing paren on AsTable also asserts NO MissingField.UseNull.
    partitionMustContain: [
      "PageSize = 25",
      "FetchPage = (start as number)",
      '[Query = [#"_start" = Text.From(start), #"_limit" = Text.From(PageSize)]]',
      "Pages = List.Generate(",
      "() => [Start = 0, Rows = FetchPage(Start)]",
      "each List.Count([Rows]) > 0",
      "each [Start = [Start] + PageSize, Rows = FetchPage(Start)]",
      "AllRows = List.Combine(Pages)",
      'AsTable = Table.FromRecords(AllRows, {"userId", "id", "title"})',
    ],
  },
  {
    // Task #459 — page-number pagination with the same deterministic stop:
    // jsonplaceholder's _page is 1-based, so at _limit=25 pages 1–4 return
    // 25 rows each and _page=5 returns [] (verified 2026-08-22), ending the
    // loop. Same feed and columns as rest-posts-paged on purpose: the only
    // variable between the two paginated kits is the paging style (offset
    // advancing by page size vs page counter advancing by 1).
    slug: "rest-posts-pagenum",
    tableName: "RestPostsPageNum",
    creatorDoc: "REST Page-Number Posts.qvf",
    noOfRecords: 100,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.posts};PaginationType=NextPage;paginationNextPageParameterName=_page;paginationNextPageInitialValue=1;paginationPageSizeParameterName=_limit;paginationPageSizeInitialValue=25;";`,
      ``,
      `RestPostsPageNum:`,
      `SQL SELECT "userId", "id", "title" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "userId", type: "INTEGER" },
      { name: "id", type: "INTEGER" },
      { name: "title", type: "TEXT" },
    ],
    dims: ["userId", "title"],
    expected:
      "Refresh SUCCEEDS: exactly 100 rows assembled by the page-number List.Generate loop — _page walks 1,2,3,4 (25 rows each via _limit=25), then the empty _page=5 stops it. 25 rows (page never advanced) or >100 rows (no stop) are bugs.",
    // Loop-shape tripwires mirroring restLoad.test.ts "page-number style —
    // real List.Generate loop" (adapted to _page/_limit/25, 1-based start).
    // The page counter advances by 1 — NOT by PageSize — while the size pair
    // rides every request. Strict mode: the closing paren on AsTable also
    // asserts NO MissingField.UseNull.
    partitionMustContain: [
      "page-number pagination",
      "PageSize = 25",
      "FetchPage = (page as number)",
      '[Query = [#"_page" = Text.From(page), #"_limit" = Text.From(PageSize)]]',
      "Pages = List.Generate(",
      "() => [Page = 1, Rows = FetchPage(Page)]",
      "each List.Count([Rows]) > 0",
      "each [Page = [Page] + 1, Rows = FetchPage(Page)]",
      "AllRows = List.Combine(Pages)",
      'AsTable = Table.FromRecords(AllRows, {"userId", "id", "title"})',
    ],
  },
  {
    // Task #463 — page-number pagination WITHOUT a size pair: the connection
    // sets ONLY the style + the page parameter (_page) + the initial value 1,
    // so the emitted M has no PageSize binding at all and the FEED's own
    // default page size drives the loop. jsonplaceholder serves 10 rows per
    // _page-only request (verified 2026-08-22): pages 1–10 return 10 rows
    // each and _page=11 returns [], the deterministic stop — no _limit is
    // ever sent. Same feed and columns as the other paginated kits on
    // purpose: the only variable vs rest-posts-pagenum is the absent size
    // pair.
    slug: "rest-posts-feedsize",
    tableName: "RestPostsFeedSize",
    creatorDoc: "REST Feed-Sized Pages.qvf",
    noOfRecords: 100,
    script: [
      `CUSTOM CONNECT TO "Provider=QvRestConnector;url=${URLS.posts};PaginationType=page;paginationPageParameterName=_page;paginationPageInitialValue=1;";`,
      ``,
      `RestPostsFeedSize:`,
      `SQL SELECT "userId", "id", "title" FROM JSON (wrap on) "root";`,
    ].join("\n"),
    fields: [
      { name: "userId", type: "INTEGER" },
      { name: "id", type: "INTEGER" },
      { name: "title", type: "TEXT" },
    ],
    dims: ["userId", "title"],
    expected:
      "Refresh SUCCEEDS: exactly 100 rows with NO page-size parameter sent — the feed's own default (10 rows/request) sizes every page, _page walks 1..10, and the empty _page=11 stops the loop. 10 rows (page never advanced) or >100 rows (no stop) are bugs.",
    // Loop-shape tripwires mirroring restLoad.test.ts "page without a size
    // pair → loop advancing by 1, no PageSize binding" (adapted to _page/1).
    // The closing ]] right after the page parameter pins the SINGLE-ENTRY
    // query record — a size pair riding along would break that fragment.
    // Strict mode: the closing paren on AsTable also asserts NO
    // MissingField.UseNull.
    partitionMustContain: [
      "page-number pagination",
      "FetchPage = (page as number)",
      '[Query = [#"_page" = Text.From(page)]]',
      "Pages = List.Generate(",
      "() => [Page = 1, Rows = FetchPage(Page)]",
      "each List.Count([Rows]) > 0",
      "each [Page = [Page] + 1, Rows = FetchPage(Page)]",
      "AllRows = List.Combine(Pages)",
      'AsTable = Table.FromRecords(AllRows, {"userId", "id", "title"})',
    ],
    // The whole point of this kit is an ABSENCE: no PageSize binding
    // anywhere — not the let-binding, not a Text.From(PageSize) query entry,
    // not the advance step (mirrors restLoad.test.ts
    // `expect(e.m).not.toContain("PageSize")`).
    partitionMustNotContain: ["PageSize"],
  },
];

// ── pipeline plumbing ────────────────────────────────────────────────────────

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

interface ConvertedKit {
  slug: string;
  jobId: string;
  qvf: Buffer;
  pbix: Buffer;
}

async function convert(app: KitApp, cookie: string): Promise<ConvertedKit> {
  const qvf = await buildHybridQvf(app);
  const headers: Record<string, string> = { ...XHR_HEADERS };
  if (cookie) headers.cookie = cookie;

  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(qvf)]), `${app.slug}.qvf`);
  const up = await fetch(`${BASE_URL}/api/upload`, { method: "POST", headers, body: form });
  if (!up.ok) throw new Error(`${app.slug}: upload failed HTTP ${up.status}: ${(await up.text()).slice(0, 300)}`);
  const upBody = (await up.json()) as { id?: string; jobId?: string };
  const jobId = upBody.id ?? upBody.jobId;
  if (!jobId) throw new Error(`${app.slug}: upload response had no job id`);

  const deadline = Date.now() + 120_000;
  let status = "";
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const jr = await fetch(`${BASE_URL}/api/jobs/${jobId}`, { headers });
    if (!jr.ok) continue;
    const job = (await jr.json()) as { status: string; errorMessage?: string };
    status = job.status;
    if (status === "failed") throw new Error(`${app.slug}: job failed: ${job.errorMessage}`);
    if (status === "completed" || status === "completed_unverified") break;
  }
  if (status !== "completed" && status !== "completed_unverified")
    throw new Error(`${app.slug}: job ${jobId} did not complete in time (last status: ${status || "unknown"})`);

  const dl = await fetch(`${BASE_URL}/api/download/${jobId}`, { headers });
  if (!dl.ok) throw new Error(`${app.slug}: download failed HTTP ${dl.status}`);
  const pbix = Buffer.from(await dl.arrayBuffer());
  return { slug: app.slug, jobId, qvf, pbix };
}

interface ExtractedM {
  parameters: Array<{ name: string; expression: string }>;
  tableName: string;
  partitionM: string;
}

/** Pull the primary table's partition M + the model parameters out of the PBIX. */
async function extractM(app: KitApp, pbix: Buffer): Promise<ExtractedM> {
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
  // Tripwire: the kit only proves something if the partition is the real
  // connector-bound query. A silent downgrade to a placeholder must fail here.
  if (!partitionM.includes("Web.Contents(")) {
    throw new Error(
      `${app.slug}: primary partition is not a live Web.Contents query — emitter downgraded?\n${partitionM}`,
    );
  }
  // Tasks #458/#460 — per-app fragment tripwires: each kit proves nothing
  // unless its partition carries the exact M shape it exists to demonstrate
  // (paging loop, UseNull vs strict FromRecords, spaced-alias renames, CSV
  // branch). A miss here means the emitter downgraded and the kit must NOT
  // ship — better a red build than a confusing Desktop session.
  for (const fragment of app.partitionMustContain ?? []) {
    if (!partitionM.includes(fragment)) {
      throw new Error(
        `${app.slug}: primary partition is missing expected fragment ${JSON.stringify(fragment)} — emitter downgraded what this kit proves?\n${partitionM}`,
      );
    }
  }
  // Task #463 — absence tripwires: some kits prove the emitter left something
  // OUT (e.g. no PageSize binding when the feed sets the page size). A hit
  // means the emitter started sending what the connection never configured.
  for (const fragment of app.partitionMustNotContain ?? []) {
    if (partitionM.includes(fragment)) {
      throw new Error(
        `${app.slug}: primary partition contains forbidden fragment ${JSON.stringify(fragment)} — emitter now emits what this kit proves absent?\n${partitionM}`,
      );
    }
  }
  const parameters = (dms.model.expressions ?? []).map((e) => ({
    name: e.name,
    expression: Array.isArray(e.expression) ? e.expression.join("\n") : e.expression,
  }));
  return { parameters, tableName: table.name, partitionM };
}

function pasteMFile(app: KitApp, m: ExtractedM): string {
  const lines: string[] = [
    `// ${app.slug} — Blank-Query fallback for the REST refresh proof (Tasks #446/#458/#459/#463).`,
    `// Use ONLY if Power BI Desktop refuses both the .pbix and the .pbit container.`,
    `// In a new blank report: Get Data → Blank Query → Advanced Editor, one query`,
    `// per section below, renamed exactly as shown. The M is extracted verbatim`,
    `// from the converted PBIX partition — do not edit it.`,
    ``,
  ];
  for (const p of m.parameters) {
    lines.push(`// ── Query 1: create a Blank Query, rename it to: ${p.name}`, p.expression, ``);
  }
  lines.push(`// ── Final query: create a Blank Query, rename it to: ${m.tableName}`, m.partitionM, ``);
  return lines.join("\n");
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`building REST proof kit against ${BASE_URL}`);
  const cookie = await login();

  for (const sub of ["fixtures", "pbix", "pbit", "paste-m"]) {
    mkdirSync(join(KIT_DIR, sub), { recursive: true });
  }

  const manifest: Array<Record<string, unknown>> = [];
  for (const app of APPS) {
    const kit = await convert(app, cookie);
    const m = await extractM(app, kit.pbix);

    writeFileSync(join(KIT_DIR, "fixtures", `${app.slug}.qvf`), kit.qvf);
    writeFileSync(join(KIT_DIR, "pbix", `${app.slug}.pbix`), kit.pbix);
    // Same OPC payload under the template extension — the legacy writer's
    // container is DataModelSchema-based (template-shaped), so Desktop may
    // accept it more readily as a .pbit.
    writeFileSync(join(KIT_DIR, "pbit", `${app.slug}.pbit`), kit.pbix);
    writeFileSync(join(KIT_DIR, "paste-m", `${app.slug}.m`), pasteMFile(app, m));

    manifest.push({
      slug: app.slug,
      table: app.tableName,
      jobId: kit.jobId,
      qvfSha256: sha256(kit.qvf),
      pbixSha256: sha256(kit.pbix),
      parameters: m.parameters.map((p) => p.name),
      expected: app.expected,
    });
    console.log(`  ${app.slug}: job ${kit.jobId} → pbix ${kit.pbix.length}B ✓`);
  }

  writeFileSync(
    join(KIT_DIR, "MANIFEST.json"),
    JSON.stringify(
      {
        task: "#446 REST refresh proof (+#458/#459/#463 paginated kits, +#460 per-kit M-shape tripwires, +#463 absence tripwires)",
        generatedAt: new Date().toISOString(),
        baseUrl: BASE_URL,
        runbook: "docs/rest-refresh-proof.md",
        kits: manifest,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`kit written to ${KIT_DIR}`);
}

main().catch((err) => {
  console.error(String(err instanceof Error ? (err.stack ?? err.message) : err));
  process.exit(1);
});
