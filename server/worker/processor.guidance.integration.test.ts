/**
 * Task #391 — end-to-end proof that uploaded QVDs get producer guidance
 * during a REAL conversion run.
 *
 * The guidance ladder itself is unit-tested (services/qvdProvenance.test.ts)
 * and the panel copy is component-tested — but the WORKER WIRING was not:
 * the dynamic `import("../services/qvdProvenance")` at both call sites, the
 * provenance opts on the pure-QVD branch, and the `guidanceEnriched` audit
 * detail on BOTH arrival paths. Enrichment is deliberately best-effort /
 * try-caught, so a regression there (e.g. an import-path typo after a
 * refactor) would silently ship reports with no guidance while every
 * existing test stayed green.
 *
 * Route-flow sqlite harness pattern (see qvdRegistry.retargetAudit
 * .integration.test.ts): scratch SQLite file, real storage, real audit
 * chain; ONLY the auth middleware (principal injection) and the `log`
 * helper from ../index are mocked. The suite runs the real `runConversion`
 * three times — exactly what inline mode fire-and-forgets — and reads
 * everything back through the same endpoints the UI queries:
 *
 *   1. producer app (.qvw whose script STOREs encounter_facts.qvd). The
 *      upstream is INLINE, which the suggestion miner cannot mine — so no
 *      pending suggestion exists later and the producer-scan outcome for
 *      the ladder is deterministic (`produced_by_job`, never an unnamed
 *      `suggestion_pending` from a pattern match).
 *   2. the bare encounter_facts.qvd (standalone_upload arrival path).
 *   3. a consumer app that LOADs the same QVD in-app (in_app_load path),
 *      proving the app-path call site enriches too (guidanceEnriched: 1).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

// ONLY auth is mocked (principal injection) — storage, the worker
// processor, the audit chain and the database run for real.
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
    (req as any).user = mocks.user;
    (req as any).isAuthenticated = () => true;
    next();
  },
  requireMinRole:
    (minRole: "admin" | "analyst" | "viewer") =>
    (req: Request, res: Response, next: NextFunction) => {
      const order = { viewer: 1, analyst: 2, admin: 3 } as const;
      const u = (req as any).user as { role: keyof typeof order } | undefined;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (order[u.role] < order[minRole]) {
        return res.status(403).json({ error: "Insufficient permissions" });
      }
      next();
    },
  requireRole:
    (..._roles: string[]) =>
    (_req: Request, _res: Response, next: NextFunction) =>
      next(),
}));

// processor.ts, jobs.ts and errorHandler import { log } from "../index".
// Mock just that helper so the server-bootstrap module graph (routes/index,
// session wiring, vite) stays out of this suite.
vi.mock("../index", () => ({ log: vi.fn() }));

// ─── Qlik fixture builders (same hybrid-header format the demo apps use) ────

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** A buffer `parseQVDFile` reads: QvdTableHeader XML, optional load script. */
function qlikHeaderBuffer(spec: {
  tableName: string;
  creatorDoc: string;
  noOfRecords: number;
  fields: Array<{ name: string; type: string }>;
  script?: string;
}): Buffer {
  const fieldsXml = spec.fields
    .map(
      (f) =>
        `<QvdFieldHeader><FieldName>${xmlEscape(f.name)}</FieldName>` +
        `<NumberFormat><Type>${xmlEscape(f.type)}</Type></NumberFormat></QvdFieldHeader>`,
    )
    .join("");
  return Buffer.from(
    `<QvdTableHeader>` +
      `<TableName>${xmlEscape(spec.tableName)}</TableName>` +
      `<CreatorDoc>${xmlEscape(spec.creatorDoc)}</CreatorDoc>` +
      `<CreateUtcTime>2026-01-05 08:00:00</CreateUtcTime>` +
      `<NoOfRecords>${spec.noOfRecords}</NoOfRecords>` +
      `<Fields>${fieldsXml}</Fields>` +
      (spec.script ? `<Script>${xmlEscape(spec.script)}</Script>` : "") +
      `</QvdTableHeader>`,
    "utf-8",
  );
}

const FIELDS = [
  { name: "EncounterID", type: "INTEGER" },
  { name: "AdmitDate", type: "DATE" },
];

// INLINE upstream on purpose: the miner only mines real connectors
// (sql_server/postgres/…), so this STORE yields NO registry suggestion —
// which keeps the guidance ladder outcome for the QVD deterministic.
const PRODUCER_SCRIPT = [
  "EncounterFacts:",
  "LOAD * INLINE [",
  "EncounterID, AdmitDate",
  "1, 2024-01-01",
  "2, 2024-01-02",
  "];",
  "",
  "STORE EncounterFacts INTO [lib://QVDs/encounter_facts.qvd] (qvd);",
].join("\n");

const CONSUMER_SCRIPT = [
  "Encounters:",
  "LOAD EncounterID, AdmitDate FROM [lib://QVDs/encounter_facts.qvd] (qvd);",
].join("\n");

// ─── Harness boot (pattern: server/db/sqlite.integration.test.ts) ───────────

let tmp: string;
let app: Express;
let storage: typeof import("../storage").storage;
let runConversion: typeof import("./processor").runConversion;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-guidance-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // real baseline migration into the scratch file

  storage = (await import("../storage")).storage;
  runConversion = (await import("./processor")).runConversion;

  const { registerJobRoutes } = await import("../routes/jobs");
  app = express();
  app.use(express.json());
  registerJobRoutes(app); // GET /api/jobs/:id + GET /api/audit-logs
}, 120_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.user = { id: "u1", username: "admin", role: "admin" };
});

/** Create a job row the same way POST /api/upload does, then run the real
 *  worker conversion inline (awaited — inline mode fire-and-forgets this
 *  exact call) and return the persisted job via the endpoint the UI reads. */
async function convert(opts: {
  name: string;
  fileName: string;
  fileType: "qvd" | "qvw" | "qvf";
  buffer: Buffer;
}): Promise<any> {
  const job = await storage.createConversionJob({
    name: opts.name,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: opts.fileName,
    sourceFileSize: opts.buffer.length,
    sourceFileType: opts.fileType,
    sourceFilePath: `/temp/it_${opts.fileName}`,
    department: null,
    submittedBy: "it-harness",
    category: null,
    tags: null,
    useTheme: true,
  });
  await runConversion(job.id, opts.buffer);
  const res = await request(app).get(`/api/jobs/${job.id}`);
  expect(res.status).toBe(200);
  return res.body;
}

/** The data_sources_discovered audit rows for one job, via the admin API. */
async function discoveryAuditRows(jobId: string): Promise<any[]> {
  const logs = await request(app).get("/api/audit-logs");
  expect(logs.status).toBe(200);
  expect(Array.isArray(logs.body)).toBe(true);
  return logs.body.filter(
    (r: any) => r.jobId === jobId && r.action === "data_sources_discovered",
  );
}

let producerJob: any; // set by the first test, read by the later ones

describe("QVD producer guidance end-to-end (real sqlite, real worker, real chain)", () => {
  it("converts the producer app (STOREs the QVD) and stamps guidanceEnriched on its app-path audit row", async () => {
    producerJob = await convert({
      name: "Encounter ETL Nightly",
      fileName: "encounter_etl_nightly.qvw",
      fileType: "qvw",
      buffer: qlikHeaderBuffer({
        tableName: "EncounterFacts",
        creatorDoc: "EncounterETLNightly.qvw",
        noOfRecords: 2,
        fields: FIELDS,
        script: PRODUCER_SCRIPT,
      }),
    });

    // Real terminal state (completed_unverified only differs by sidecar
    // fleet posture, which is not under test here).
    expect(["completed", "completed_unverified"]).toContain(producerJob.status);
    expect(producerJob.errorMessage).toBeFalsy();

    // The persisted report keeps the load script — the exact artifact the
    // later producer scan (findJobsStoringQvds) reads STORE statements from.
    expect(producerJob.conversionReport.qvdMetadata.loadScript).toContain(
      "STORE EncounterFacts INTO [lib://QVDs/encounter_facts.qvd]",
    );
    // INLINE emits REAL M — no placeholder rows, so nothing to enrich here.
    expect(producerJob.conversionReport.mFidelity.counts.placeholder).toBe(0);

    // App-path audit row: `guidanceEnriched` must be present even when 0 —
    // dropping the key entirely is exactly the silent regression #391 guards.
    const rows = await discoveryAuditRows(producerJob.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].details.op).toBeUndefined(); // app path, not pure_qvd_synthesized
    expect(rows[0].details.guidanceEnriched).toBe(0);
    expect(rows[0].details.real).toBe(1);
    expect(rows[0].details.placeholder).toBe(0);
    // Written through the real tamper-evident chain, not a shortcut insert.
    expect(rows[0].rowHash).toMatch(/^[0-9a-f]{64}$/);

    // Premise check for the ladder determinism below: an INLINE upstream is
    // NOT minable, so the producer conversion must NOT have inserted a
    // pending registry suggestion (which would preempt the producer scan
    // with an unnamed suggestion_pending at step 1 of the ladder).
    const all = await request(app).get("/api/audit-logs");
    const mined = all.body.filter(
      (r: any) =>
        r.jobId === producerJob.id &&
        r.action === "qvd_registry_changed" &&
        r.details?.op === "suggestions_mined",
    );
    expect(mined).toHaveLength(0);
  }, 90_000);

  it("gives the bare .qvd upload produced_by_job guidance naming the producer (standalone path)", async () => {
    const qvdJob = await convert({
      name: "encounter_facts",
      fileName: "encounter_facts.qvd",
      fileType: "qvd",
      buffer: qlikHeaderBuffer({
        tableName: "EncounterFacts",
        creatorDoc: "EncounterETLNightly.qvw",
        noOfRecords: 250,
        fields: FIELDS,
        // no script — a bare QVD arrives with header metadata only
      }),
    });

    expect(["completed", "completed_unverified"]).toContain(qvdJob.status);
    expect(qvdJob.errorMessage).toBeFalsy();

    // Persisted report: the pure-QVD branch declared its provenance and the
    // worker's enrichment call resolved the producer via the real DB scan.
    const tables = qvdJob.conversionReport.mFidelity.tables;
    expect(tables).toHaveLength(1);
    const row = tables[0];
    expect(row.provenance).toBe("standalone_upload");
    expect(row.qvdBasename).toBe("encounter_facts.qvd");
    expect(row.fidelity).toBe("placeholder");
    expect(row.reason).toBe("qvd_requires_upstream_conversion");
    // Deterministically produced_by_job (see PRODUCER_SCRIPT note): the
    // producer's script has no minable upstream, so no pending suggestion
    // exists and the re-mine yields nothing — claiming suggestion_pending
    // here would be a fabrication. The guidance must NAME the producer.
    expect(row.guidance).toEqual({
      kind: "produced_by_job",
      producerJobId: producerJob.id,
      producerJobName: "Encounter ETL Nightly",
    });

    // Pure-QVD audit row carries the enrichment tally through the real chain.
    const rows = await discoveryAuditRows(qvdJob.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].details.op).toBe("pure_qvd_synthesized");
    expect(rows[0].details.placeholder).toBe(1);
    expect(rows[0].details.guidanceEnriched).toBe(1);
    expect(rows[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 90_000);

  it("gives an app that LOADs the same QVD in-app the same producer guidance (in-app path)", async () => {
    const consumerJob = await convert({
      name: "ED Dashboard",
      fileName: "ed_dashboard.qvw",
      fileType: "qvw",
      buffer: qlikHeaderBuffer({
        tableName: "Encounters",
        creatorDoc: "EDDashboard.qvw",
        noOfRecords: 0,
        fields: FIELDS,
        script: CONSUMER_SCRIPT,
      }),
    });

    expect(["completed", "completed_unverified"]).toContain(consumerJob.status);
    expect(consumerJob.errorMessage).toBeFalsy();

    // Same vocabulary as the standalone path — one fidelity engine, one
    // guidance ladder — but stamped in_app_load by the script analyzer.
    const tables = consumerJob.conversionReport.mFidelity.tables;
    expect(tables).toHaveLength(1);
    const row = tables[0];
    expect(row.provenance).toBe("in_app_load");
    expect(row.qvdBasename).toBe("encounter_facts.qvd");
    expect(row.fidelity).toBe("placeholder");
    expect(row.guidance).toEqual({
      kind: "produced_by_job",
      producerJobId: producerJob.id,
      producerJobName: "Encounter ETL Nightly",
    });

    // App-path audit row shows a NON-zero enrichment tally — proving the
    // first call site in processor.ts actually enriches, not just stamps 0.
    const rows = await discoveryAuditRows(consumerJob.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].details.op).toBeUndefined();
    expect(rows[0].details.placeholder).toBe(1);
    expect(rows[0].details.guidanceEnriched).toBe(1);
    expect(rows[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 90_000);
});
