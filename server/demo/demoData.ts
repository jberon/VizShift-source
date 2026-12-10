/**
 * Demo-data loader (Settings → Sample data).
 *
 * Seeds a small set of synthetic, PHI-free hospital Qlik apps and pushes
 * them through the REAL conversion pipeline via the same enqueue path an
 * upload takes (`enqueueOrRun`). Nothing about the resulting jobs is
 * fabricated: parse, translation, confidence, M emission, visual
 * translation and validation-rule generation all run for real — the
 * inputs are just bundled instead of uploaded.
 *
 * Labeling/removal contract (demo/sample-data honesty):
 * - every seeded job sets the `is_sample_data` column (migration 0047)
 *   plus two display-only markers: the `sample-data` tag and
 *   `submittedBy: "Sample Data Loader"`;
 * - `GET /api/portal-status` exposes `demoData: true` while any such
 *   job exists, which switches the client's demo-mode banner/badges on;
 * - the status/remove/presence predicate keys on the COLUMN alone.
 *   Neither string marker is trustworthy: `tags` is user-editable via
 *   PATCH /api/jobs/:id and `submittedBy` is client-suppliable at
 *   upload time (POST /api/jobs form field) — a crafted upload could
 *   spoof both. `is_sample_data` is written exclusively by this module;
 *   no API route accepts it from a request body. Deletion cascades to
 *   children via storage's FK-aware `deleteConversionJobs`;
 * - both operations write tamper-evident audit rows
 *   (`demo_data_seeded` / `demo_data_removed`).
 */
import { randomUUID } from "crypto";
import type { ConversionReport } from "@shared/schema";
import { storage } from "../storage";
import { buildSampleQlikApps } from "./sampleQlikApps";

/** Display-only label; user-editable via PATCH, so never part of the predicate. */
export const DEMO_DATA_TAG = "sample-data";
/** Display-only attribution; client-suppliable at upload, so never part of the predicate. */
export const DEMO_DATA_SUBMITTED_BY = "Sample Data Loader";

/**
 * The one predicate every status/remove/presence path flows through.
 * Keys exclusively on the server-written `is_sample_data` column — see
 * the module doc for why the string markers cannot be trusted.
 */
function isSampleJob(j: { isSampleData?: boolean | null }): boolean {
  return j.isSampleData === true;
}

export interface DemoDataJobSummary {
  id: string;
  name: string;
  status: string;
  progress: number | null;
}

export interface DemoDataStatus {
  present: boolean;
  jobCount: number;
  jobs: DemoDataJobSummary[];
}

/** Actor/context info threaded into audit rows. */
export interface DemoDataContext {
  userId?: string | null;
  username?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function getDemoDataStatus(): Promise<DemoDataStatus> {
  const jobs = await storage.getConversionJobs();
  const demoJobs = jobs.filter(isSampleJob);
  return {
    present: demoJobs.length > 0,
    jobCount: demoJobs.length,
    jobs: demoJobs.map((j) => ({
      id: j.id,
      name: j.name,
      status: j.status,
      progress: j.progress ?? null,
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Cheap cached presence probe for the PUBLIC /api/portal-status endpoint.
// Must never throw and must not hit the DB on every probe.
// ─────────────────────────────────────────────────────────────────────────────

const PRESENCE_CACHE_TTL_MS = 30_000;
let presenceCache: { present: boolean; at: number } | null = null;

export function invalidateDemoDataCache(): void {
  presenceCache = null;
}

export async function demoDataPresent(): Promise<boolean> {
  if (presenceCache && Date.now() - presenceCache.at < PRESENCE_CACHE_TTL_MS) {
    return presenceCache.present;
  }
  const status = await getDemoDataStatus();
  presenceCache = { present: status.present, at: Date.now() };
  return status.present;
}

// ─────────────────────────────────────────────────────────────────────────────
// Seed / remove
// ─────────────────────────────────────────────────────────────────────────────

export type SeedDemoDataResult =
  | { alreadySeeded: true; jobs: DemoDataJobSummary[] }
  | { alreadySeeded: false; seeded: true; jobs: DemoDataJobSummary[] };

/**
 * In-process seed mutex: two concurrent POST /api/seed calls (double-click,
 * two admin tabs) must not both pass the presence check and double-seed.
 * The second caller awaits the first's work and reports `alreadySeeded`.
 * Scope: single web process — the supported single-VM install. A
 * multi-replica web tier could still double-seed across nodes; worst case
 * is a duplicate demo set that Remove clears, never customer-data damage.
 */
let seedInFlight: Promise<SeedDemoDataResult> | null = null;

export async function seedDemoData(ctx: DemoDataContext): Promise<SeedDemoDataResult> {
  if (seedInFlight) {
    const first = await seedInFlight;
    return { alreadySeeded: true, jobs: first.jobs };
  }
  seedInFlight = doSeedDemoData(ctx);
  try {
    return await seedInFlight;
  } finally {
    seedInFlight = null;
  }
}

async function doSeedDemoData(ctx: DemoDataContext): Promise<SeedDemoDataResult> {
  const existing = await getDemoDataStatus();
  if (existing.present) {
    return { alreadySeeded: true, jobs: existing.jobs };
  }

  // Lazy imports: keep this module (used by the public portal-status
  // probe) from pulling the whole jobs-route/worker graph at load time.
  const { enqueueOrRun } = await import("../routes/jobs");
  const { parseQVDFile } = await import("../conversion");
  const { translateQlikToDAX } = await import("../expressionTranslator");
  const { parseSectionAccessScript } = await import("../services/sectionAccessParser");

  const apps = await buildSampleQlikApps();
  const created: DemoDataJobSummary[] = [];

  for (const app of apps) {
    const job = await storage.createConversionJob({
      name: app.name,
      status: "pending",
      priority: app.priority,
      progress: 0,
      sourceFileName: app.fileName,
      sourceFileSize: app.buffer.length,
      sourceFileType: "qvf",
      sourceFilePath: `/temp/${randomUUID()}_${app.fileName}`,
      department: app.department,
      submittedBy: DEMO_DATA_SUBMITTED_BY,
      category: "Sample Data",
      tags: [DEMO_DATA_TAG],
      useTheme: true,
      dataClass: "deidentified",
      // The authoritative provenance marker (migration 0047); the tag and
      // submittedBy above are display-only.
      isSampleData: true,
    });
    created.push({ id: job.id, name: job.name, status: job.status, progress: job.progress ?? 0 });

    // Stage the same artifacts an analyst would create in the product,
    // using the same production code paths — BEFORE the conversion runs,
    // so the processor picks them up (e.g. Section Access → RLS stamping
    // reads persisted rules at conversion time):
    //
    // 1. Expressions: run each app expression through the real
    //    Qlik→DAX translator (what the Expression Converter does) and
    //    persist the results. Confidence/status below is derived from
    //    the translator's actual output — never invented.
    // 2. Section Access rules: parse the app's load script with the
    //    real script parser (what POST /api/section-access/parse does).
    const parsed = await parseQVDFile(app.buffer);

    const reportExpressionRows: NonNullable<ConversionReport["expressionConversions"]> = [];
    const flaggedReasonTokens: string[] = [];
    for (const ex of parsed.expressions ?? []) {
      const t = translateQlikToDAX(ex.expression);
      // "kept unchanged" means the emitted text still contains a Qlik
      // function the translator could not map — that is not runnable DAX,
      // so it is a manual rewrite, not merely a review item.
      const unrunnable =
        t.mustRewrite === true || t.warnings.some((w) => w.includes("kept unchanged"));
      const translationStatus = unrunnable
        ? "manual_required"
        : t.confidence === "high" && t.warnings.length === 0
          ? "translated"
          : "needs_review";
      const expressionType = ex.expression.includes("{<")
        ? "set_analysis"
        : /\b(Peek|Previous|RowNo|RecNo)\s*\(/i.test(ex.expression)
          ? "script"
          : "aggregation";
      await storage.createExpression({
        jobId: job.id,
        name: ex.name,
        qlikExpression: ex.expression,
        daxExpression: t.translated,
        expressionType,
        translationStatus,
        complexity:
          t.confidence === "high" ? "simple" : t.confidence === "medium" ? "moderate" : "complex",
        notes:
          [ex.description, ...t.warnings].filter(Boolean).join(" | ") || null,
      });
      reportExpressionRows.push({
        original: ex.expression,
        converted: t.translated,
        // The report JSON's type union has no "aggregation" — plain
        // aggregations are "expression" there.
        type: expressionType === "aggregation" ? "expression" : expressionType,
        status:
          translationStatus === "manual_required"
            ? "manual_review"
            : translationStatus === "needs_review"
              ? "warning"
              : "success",
        notes: [ex.description, ...t.warnings].filter(Boolean).join(" | ") || undefined,
      });
      if (translationStatus === "manual_required") {
        flaggedReasonTokens.push(...(t.mustRewriteReasons ?? []));
      }
    }

    if (parsed.loadScript) {
      const sa = parseSectionAccessScript(parsed.loadScript);
      for (const candidate of sa.rules) {
        await storage.createSectionAccessRule({ ...candidate, jobId: job.id });
      }
    }

    // Same path an upload takes: persists the buffer for external-worker
    // installs, then runs the conversion inline (default) or leaves the
    // job pending for the worker to claim.
    await enqueueOrRun(job.id, app.buffer, {
      ipAddress: ctx.ipAddress ?? "demo-loader",
      userAgent: ctx.userAgent ?? "demo-loader",
    });

    // Mirror the same translator outcomes into the persisted conversion
    // report — the report surfaces (queue modal Expressions tab, /fidelity
    // drill-down) read ONLY `conversionReport.expressionConversions`; the
    // expressions table above feeds the converter library, not the report.
    // The inline conversion behind enqueueOrRun is fire-and-forget, so the
    // engine's report does NOT exist yet at this point: a bounded background
    // poller merges the staged rows in once the engine writes its report
    // (engine output always wins — see stampReportExpressionsWhenConverted).
    void stampReportExpressionsWhenConverted(
      job.id,
      reportExpressionRows,
      flaggedReasonTokens,
    ).catch((e) =>
      console.warn(`[demo-data] expression stamp failed for job ${job.id}:`, e),
    );
  }

  await storage.createAuditLog({
    jobId: null,
    action: "demo_data_seeded",
    details: {
      jobCount: created.length,
      names: created.map((j) => j.name),
      tag: DEMO_DATA_TAG,
    },
    ipAddress: ctx.ipAddress ?? null,
    userAgent: ctx.userAgent ?? null,
    userId: ctx.userId ?? null,
    username: ctx.username ?? null,
  });

  invalidateDemoDataCache();
  return { alreadySeeded: false, seeded: true, jobs: created };
}

const REPORT_STAMP_TIMEOUT_MS = 90_000;
const REPORT_STAMP_POLL_MS = 1_000;

/**
 * Live registry of in-flight report stamps. Lets tests (and any caller)
 * deterministically drain background stamping instead of sleeping, and
 * keeps the set of outstanding pollers observable.
 */
const pendingDemoStamps = new Set<Promise<void>>();

/** Await every in-flight background stamp (test hook; safe in prod). */
export async function flushPendingDemoStamps(): Promise<void> {
  while (pendingDemoStamps.size > 0) {
    await Promise.allSettled(Array.from(pendingDemoStamps));
  }
}

/**
 * Merge the seed loop's staged expression rows into a job's persisted
 * conversion report once the (fire-and-forget) inline conversion has
 * written it. Bounded poll — seeding must stay fast for the UI, so this
 * runs in the background instead of blocking POST /api/seed.
 *
 * Honesty rules:
 *  - The engine's own output wins: if it wrote ANY expression rows, this
 *    stamps nothing.
 *  - A failed conversion gets no stamp (nothing honest to report).
 *  - A vanished job (sample data removed mid-conversion) exits silently.
 *  - A timeout is logged loudly rather than swallowed.
 *
 * Concurrency note: the check-then-write below is read-modify-write, not
 * a storage-level compare-and-set. The merge is built from the SAME
 * read it was checked against (freshest possible), so the race window is
 * one await. Accepted for this path: it runs only for seeded sample jobs
 * on the single-process install, and the engine writes the report exactly
 * once (report + terminal status in one update) — the other report
 * writers (autopilot, triage, AI fixer, measured fidelity) act on
 * user/AI actions that can't plausibly target a job mid-seed. If this
 * pattern is ever lifted to customer-data paths, make it a conditional
 * update in the storage layer instead.
 */
function stampReportExpressionsWhenConverted(
  jobId: string,
  rows: NonNullable<ConversionReport["expressionConversions"]>,
  reasonTokens: string[],
): Promise<void> {
  const p = stampReportExpressionsCore(jobId, rows, reasonTokens);
  pendingDemoStamps.add(p);
  void p.catch(() => {}).finally(() => pendingDemoStamps.delete(p));
  return p;
}

async function stampReportExpressionsCore(
  jobId: string,
  rows: NonNullable<ConversionReport["expressionConversions"]>,
  reasonTokens: string[],
): Promise<void> {
  if (rows.length === 0) return;
  const deadline = Date.now() + REPORT_STAMP_TIMEOUT_MS;
  for (;;) {
    const job = await storage.getConversionJob(jobId);
    if (!job) return;
    const engineReport = (job.conversionReport ?? null) as ConversionReport | null;
    if (engineReport) {
      if ((engineReport.expressionConversions?.length ?? 0) > 0) return;
      const flagged = rows.filter((r) => r.status !== "success").length;
      const flaggedReasons: Record<string, number> = {};
      for (const token of reasonTokens) {
        flaggedReasons[token] = (flaggedReasons[token] ?? 0) + 1;
      }
      await storage.updateConversionJob(jobId, {
        conversionReport: {
          ...engineReport,
          expressionConversions: rows,
          expressionFidelity: {
            total: rows.length,
            autoTranslated: rows.length - flagged,
            flagged,
            flaggedReasons,
          },
        },
      });
      return;
    }
    if (job.status === "failed") return;
    if (Date.now() > deadline) {
      console.warn(
        `[demo-data] expression stamp skipped for job ${jobId}: no conversion report after ${REPORT_STAMP_TIMEOUT_MS / 1000}s`,
      );
      return;
    }
    await new Promise((r) => setTimeout(r, REPORT_STAMP_POLL_MS));
  }
}

export interface RemoveDemoDataResult {
  removed: number;
  names: string[];
}

export async function removeDemoData(ctx: DemoDataContext): Promise<RemoveDemoDataResult> {
  const status = await getDemoDataStatus();
  if (!status.present) {
    return { removed: 0, names: [] };
  }

  const ids = status.jobs.map((j) => j.id);
  const names = status.jobs.map((j) => j.name);
  await storage.deleteConversionJobs(ids);

  await storage.createAuditLog({
    jobId: null,
    action: "demo_data_removed",
    details: { jobCount: ids.length, names, tag: DEMO_DATA_TAG },
    ipAddress: ctx.ipAddress ?? null,
    userAgent: ctx.userAgent ?? null,
    userId: ctx.userId ?? null,
    username: ctx.username ?? null,
  });

  invalidateDemoDataCache();
  return { removed: ids.length, names };
}
