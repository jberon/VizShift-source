import { storage, type IStorage } from "../storage";
import type { AuditWritePayload } from "../audit/chain";
import {
  parseQVDFile,
  analyzeLoadScriptFidelity,
  analyzeStatementsFidelity,
  synthesizeQvdStatement,
  linkDiscoveredDataSourcesToJob,
  generatePBIXFile,
  QvdParseError,
  type PbixEmitDiagnostics,
} from "../conversion";
import { workerConfig } from "../config";
import { createHash } from "node:crypto";
import { parseAdmission } from "./admission";
import { readBoundedHead } from "./boundedRead";
import { translateQlikToDAX, extractReasonKeys, MANUAL_REVIEW_REASON_KEYS } from "../expressionTranslator";
import type { PatternContext } from "../services/patternLibrary";
import {
  buildBackingObjectContext,
} from "../services/timeIntelModel";
import { getStorageAdapter } from "../storage-adapter";
import { generateValidationRules } from "../services/validationRuleGenerator";
import { translateVisuals, outcomesToVisualMappingInserts } from "../services/visualTranslator";
import { loadMeasureNamingConfig, loadMeasureNamingMeta } from "../services/measureNamingSettings";
import { computeMeasureNamingPlan } from "../services/measureNamingConvention";
import type { ConversionReport, ConversionJob, Expression, ExpressionTypeEnum } from "@shared/schema";
import { buildSourceTypeReportArtifacts, mapQvdSourceType } from "@shared/sourceTypeMapping";
import { log } from "../index";
import { enqueueMeasureFidelityJob } from "../services/measureFidelityQueue";

export interface ConversionContext {
  ipAddress: string;
  userAgent: string;
  /**
   * Worker that owns this job's lease. When set, the processor runs an
   * intra-phase heartbeat that refreshes `claimed_at` periodically so the
   * reaper doesn't kill a healthy long-running conversion. Optional — when
   * omitted (e.g. inline mode in tests) heartbeats are skipped.
   */
  workerId?: string;
  /** Durable generation minted by the claim that started this attempt. */
  attemptGeneration?: number;
  /** Heartbeat cadence in ms. Defaults to 30s. */
  heartbeatIntervalMs?: number;
  /** Consecutive heartbeat errors tolerated before the lease becomes uncertain. */
  heartbeatFailureLimit?: number;
  /**
   * Task #302: override for the post-admission conversion watchdog budget.
   * Defaults to `workerConfig.jobWatchdogMs` (JOB_WATCHDOG_MS, 30 min);
   * 0 disables. Primarily a test seam.
   */
  watchdogMs?: number;
  /**
   * Task #553: override for the admission-WAIT ceiling. Defaults to
   * `workerConfig.admissionWaitCeilingMs` (ADMISSION_WAIT_CEILING_MS,
   * 45 min); 0 disables. Primarily a test seam.
   */
  admissionWaitCeilingMs?: number;
}

/**
 * Task #302: thrown when the post-admission phases exceed the watchdog
 * budget. The message deliberately avoids every TRANSIENT_PATTERNS phrase
 * (no "timed out", "timeout", "failed to connect", …) so
 * `isTransientError()` classifies it as PERMANENT — a watchdog kill must
 * not be auto-retried into the same hang.
 */
export class ConversionJobTimeoutError extends Error {
  constructor(budgetMs: number) {
    super(
      `Conversion watchdog: job exceeded the ${Math.round(budgetMs / 60_000)}-minute post-admission budget (JOB_WATCHDOG_MS) and was abandoned so the worker can keep claiming; this stalled attempt can no longer write results`,
    );
    this.name = "ConversionJobTimeoutError";
  }
}

export class ConversionLeaseLostError extends Error {
  constructor(jobId: string, reason: "ownership_lost" | "heartbeat_unavailable") {
    super(
      reason === "ownership_lost"
        ? `Conversion lease lost for job ${jobId}; terminating the stale worker attempt`
        : `Conversion lease became uncertain for job ${jobId} after sustained heartbeat failures; terminating the worker attempt`,
    );
    this.name = "ConversionLeaseLostError";
  }
}

export function isFatalConversionAttemptError(error: unknown): boolean {
  return error instanceof ConversionJobTimeoutError || error instanceof ConversionLeaseLostError;
}

/**
 * Race conversion phases against the watchdog and lease-abort signal.
 * Fatal outcomes propagate to the worker loop, whose process boundary is
 * killed and restarted; the underlying promise therefore cannot outlive the
 * admission capacity it holds in production.
 */
async function raceWithWatchdog<T>(
  phases: Promise<T>,
  budgetMs: number,
  jobId: string,
  controller: AbortController,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let removeAbortListener: (() => void) | undefined;
  try {
    const aborted = new Promise<never>((_, reject) => {
      const onAbort = () =>
        reject(controller.signal.reason ?? new ConversionLeaseLostError(jobId, "ownership_lost"));
      if (controller.signal.aborted) {
        onAbort();
        return;
      }
      controller.signal.addEventListener("abort", onAbort, { once: true });
      removeAbortListener = () => controller.signal.removeEventListener("abort", onAbort);
    });
    return await Promise.race([
      phases,
      aborted,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => {
            const error = new ConversionJobTimeoutError(budgetMs);
            controller.abort(error);
            reject(error);
          },
          budgetMs,
        );
        timer.unref?.();
      }),
    ]);
  } catch (err) {
    if (err instanceof ConversionJobTimeoutError) {
      phases.catch((zombieErr) =>
        log(
          `runConversion: watchdog-abandoned job ${jobId} settled late: ${zombieErr instanceof Error ? zombieErr.message : String(zombieErr)}`,
          "warn",
        ),
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    removeAbortListener?.();
  }
}

async function raceWithAttemptAbort<T>(
  operation: Promise<T>,
  jobId: string,
  signal: AbortSignal,
): Promise<T> {
  let remove: (() => void) | undefined;
  try {
    const aborted = new Promise<never>((_, reject) => {
      const onAbort = () =>
        reject(signal.reason ?? new ConversionLeaseLostError(jobId, "ownership_lost"));
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      remove = () => signal.removeEventListener("abort", onAbort);
    });
    return await Promise.race([operation, aborted]);
  } finally {
    remove?.();
  }
}

const SYSTEM_CONTEXT: ConversionContext = {
  ipAddress: "worker",
  userAgent: "vizshift-worker",
};

/**
 * Start a periodic heartbeat that refreshes `claimed_at` on the given job.
 * Returns a `stop()` function that cancels the timer. If a heartbeat call
 * comes back false (job no longer owned by us — e.g. reaped due to a previous
 * timer-skew incident, or admin intervention), the heartbeat self-cancels.
 */
function startHeartbeat(
  jobId: string,
  workerId: string,
  attemptGeneration: number,
  intervalMs: number,
  controller: AbortController,
  failureLimit: number,
): () => void {
  let consecutiveErrors = 0;
  let heartbeatInFlight = false;
  const handle = setInterval(async () => {
    if (heartbeatInFlight || controller.signal.aborted) return;
    heartbeatInFlight = true;
    try {
      const ok = await storage.heartbeatJob(jobId, workerId, attemptGeneration);
      if (!ok) {
        log(`Heartbeat: lost ownership of job ${jobId}, stopping heartbeat`, "warn");
        clearInterval(handle);
        controller.abort(new ConversionLeaseLostError(jobId, "ownership_lost"));
        return;
      }
      consecutiveErrors = 0;
    } catch (err) {
      consecutiveErrors++;
      log(`Heartbeat error for job ${jobId}: ${(err as Error).message}`, "warn");
      if (consecutiveErrors >= failureLimit) {
        clearInterval(handle);
        controller.abort(new ConversionLeaseLostError(jobId, "heartbeat_unavailable"));
      }
    } finally {
      heartbeatInFlight = false;
    }
  }, intervalMs);
  // Don't keep the process alive solely for the heartbeat timer.
  if (typeof handle.unref === "function") handle.unref();
  return () => clearInterval(handle);
}

/**
 * Run a single conversion to completion. Pure logic — does not poll or claim.
 *
 * @param jobId  The conversion job to run.
 * @param buffer Optional in-memory buffer. When omitted, the worker fetches
 *               the source file from the configured storage adapter using
 *               the job's `sourceFilePath`.
 * @param ctx    Audit-log attribution (defaults to "worker").
 */
export async function runConversion(
  jobId: string,
  buffer: Buffer | null,
  ctx: ConversionContext = SYSTEM_CONTEXT,
): Promise<void> {
  const job = await storage.getConversionJob(jobId);
  if (!job) {
    log(`runConversion: job ${jobId} not found`, "error");
    return;
  }

  // Task #294: the heartbeat now starts BEFORE any source bytes are loaded
  // (previously it started after), so the lease stays fresh while the job
  // waits in the admission queue or streams its source — the 15-min reaper
  // must never mistake a memory-queued job for a crashed worker.
  const attemptGeneration = ctx.attemptGeneration ?? job.attemptGeneration ?? 0;
  const attemptController = new AbortController();
  let containmentRequired = false;
  const stopHeartbeat = ctx.workerId
    ? startHeartbeat(
        jobId,
        ctx.workerId,
        attemptGeneration,
        ctx.heartbeatIntervalMs ?? 30_000,
        attemptController,
        Math.max(1, ctx.heartbeatFailureLimit ?? 3),
      )
    : () => {};

  // Sprint #8: phase writes go through an ownership-guarded helper so admin
  // force-requeue/force-fail (and reaper-driven requeues whose worker later
  // wakes up) can't be silently overwritten by a still-running processor.
  // In tests / inline mode without a workerId, fall back to the unguarded
  // path so the existing legacy behavior is preserved.
  const phaseUpdate = async (updates: Partial<ConversionJob>): Promise<boolean> => {
    if (!ctx.workerId) {
      await storage.updateConversionJob(jobId, updates);
      return true;
    }
    const updated = await storage.updateOwnedJob(
      jobId,
      ctx.workerId,
      updates,
      attemptGeneration,
    );
    if (!updated) {
      const error = new ConversionLeaseLostError(jobId, "ownership_lost");
      containmentRequired = true;
      attemptController.abort(error);
      throw error;
    }
    return !!updated;
  };

  const attemptMutation = async <T>(
    mutate: (attemptStorage: IStorage) => Promise<T>,
    buildAudits?: (
      result: T,
    ) => Array<Parameters<IStorage["createAuditLog"]>[0]>,
  ): Promise<T> => {
    if (!ctx.workerId) {
      const result = await mutate(storage);
      for (const audit of buildAudits?.(result) ?? []) {
        await storage.createAuditLog(audit);
      }
      return result;
    }
    const result = await storage.runConversionAttemptMutation({
      jobId,
      workerId: ctx.workerId,
      expectedGeneration: attemptGeneration,
      mutate,
      buildAudits: buildAudits
        ? (value) =>
            buildAudits(value).map(
              (audit): AuditWritePayload => ({
                ...audit,
                jobId: audit.jobId ?? null,
                details: audit.details ?? null,
                ipAddress: audit.ipAddress ?? null,
                userAgent: audit.userAgent ?? null,
                userId: audit.userId ?? null,
                username: audit.username ?? null,
              }),
            )
        : undefined,
    });
    if (result === null) {
      const error = new ConversionLeaseLostError(jobId, "ownership_lost");
      containmentRequired = true;
      attemptController.abort(error);
      throw error;
    }
    return result;
  };

  const completedMutation = async <T>(
    mutate: (attemptStorage: IStorage) => Promise<T>,
    buildAudits?: (
      result: T,
    ) => Array<Parameters<IStorage["createAuditLog"]>[0]>,
  ): Promise<T> => {
    if (!ctx.workerId) {
      const result = await mutate(storage);
      for (const audit of buildAudits?.(result) ?? []) {
        await storage.createAuditLog(audit);
      }
      return result;
    }
    const result = await storage.runCompletedConversionMutation({
      jobId,
      expectedGeneration: attemptGeneration,
      mutate,
      buildAudits: buildAudits
        ? (value) =>
            buildAudits(value).map(
              (audit): AuditWritePayload => ({
                ...audit,
                jobId: audit.jobId ?? null,
                details: audit.details ?? null,
                ipAddress: audit.ipAddress ?? null,
                userAgent: audit.userAgent ?? null,
                userId: audit.userId ?? null,
                username: audit.username ?? null,
              }),
            )
        : undefined,
    });
    if (result === null) {
      const error = new ConversionLeaseLostError(jobId, "ownership_lost");
      containmentRequired = true;
      attemptController.abort(error);
      throw error;
    }
    return result;
  };

  const rethrowFatalAttemptError = (error: unknown): void => {
    if (isFatalConversionAttemptError(error)) throw error;
  };

  const ownedTransitionWithAudit = async (
    updates: Partial<ConversionJob>,
    audit: Parameters<IStorage["createAuditLog"]>[0],
  ): Promise<boolean> => {
    if (!ctx.workerId) {
      await storage.updateConversionJob(jobId, updates);
      await storage.createAuditLog(audit);
      return true;
    }
    const updated = await storage.updateOwnedJobWithAudit({
      jobId,
      workerId: ctx.workerId,
      expectedGeneration: attemptGeneration,
      updates,
      audit: {
        ...audit,
        jobId: audit.jobId ?? null,
        details: audit.details ?? null,
        ipAddress: audit.ipAddress ?? null,
        userAgent: audit.userAgent ?? null,
        userId: audit.userId ?? null,
        username: audit.username ?? null,
      },
    });
    return !!updated;
  };

  // Task #294: idempotent release of the parse-memory admission budget.
  // Assigned after acquire; called on the happy path right after parse and
  // again in `finally` so an early return / thrown error can't leak budget.
  let releaseAdmission: () => void = () => {};
  let generatedPbixObjectPath: string | null = null;
  let conversionCommitted = false;

  try {
    // Task #136 — conversion_minutes quota gate at the start of the
    // worker. We can't know wall-clock duration in advance; enforce
    // a 1-minute lower bound so a met-or-zero cap refuses the
    // conversion before it consumes any worker capacity. The job is
    // marked failed with a quota-specific terminal reason so the UI
    // can surface it. Real wall-clock minutes are recorded at
    // terminal completion.
    try {
      const { enforceQuotaOrAudit } = await import("../services/metering");
      await enforceQuotaOrAudit({
        orgId: job.department ?? null,
        kind: "conversion_minutes",
        amount: 1,
        jobId,
        ipAddress: ctx.ipAddress ?? null,
        userAgent: ctx.userAgent ?? null,
        caller: "worker_conversion",
        auditBreach: false,
      });
    } catch (err) {
      if ((err as { code?: string })?.code === "QUOTA_EXCEEDED") {
        const quota = err as {
          orgId?: string; kind?: string; used?: number; amount?: number; cap?: number;
        };
        const wrote = await ownedTransitionWithAudit(
          {
            status: "failed",
            progress: 0,
            terminalReason: "error",
            errorMessage: "QUOTA_EXCEEDED: conversion_minutes cap reached for this department.",
            workerId: null,
            claimedAt: null,
          },
          {
            jobId,
            action: "quota_exceeded",
            details: {
              caller: "worker_conversion",
              orgId: quota.orgId,
              kind: quota.kind,
              used: quota.used,
              amount: quota.amount,
              cap: quota.cap,
            },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          },
        );
        if (!wrote && ctx.workerId) {
          const leaseError = new ConversionLeaseLostError(jobId, "ownership_lost");
          containmentRequired = true;
          attemptController.abort(leaseError);
          throw leaseError;
        }
        return;
      }
      log(`runConversion: quota enforce failed (passing): ${(err as Error).message}`, "warn");
    }
    // Each status transition refreshes the lease (claimedAt) so the reaper
    // doesn't treat a healthy long-running conversion as a crashed worker.
    if (!(await phaseUpdate({ status: "parsing", progress: 10, claimedAt: new Date() }))) {
      log(`runConversion: lost ownership of job ${jobId} before parsing; aborting`, "warn");
      return;
    }
    await attemptMutation(
      async () => true,
      () => [{
        jobId, action: "conversion_started", details: { attemptGeneration },
        ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
      }],
    );

    // Task #294 — size-aware admission: the memory-expensive section
    // (source-buffer load + parse) is gated by the cumulative in-flight
    // byte budget so an 8-way fan-out of 500 MB files can't OOM the
    // process. Queued jobs keep their lease fresh via the heartbeat
    // started above; the ownership-guarded phaseUpdate after acquire (the
    // `converting` transition below) aborts cleanly if an admin
    // force-requeued/failed the job while it waited.
    const loadPlan = buffer && buffer.length > 0
      ? { cost: buffer.length, mode: "inline" as const }
      : await raceWithAttemptAbort(
          planSourceLoad(job),
          jobId,
          attemptController.signal,
        );
    // Task #553 — the wait itself gets a generous ceiling: if every
    // budget-holder is wedged in a way the post-admission watchdog can't
    // catch, a queued job would otherwise wait forever with only a log
    // warning. The ceilinged waiter is removed from the FIFO (followers
    // drain past it) and the AdmissionWaitCeilingError below classifies
    // PERMANENT — retrying would just re-enter the same starved queue.
    const admissionWaitStart = Date.now();
    releaseAdmission = await parseAdmission.acquire(loadPlan.cost, {
      maxWaitMs: ctx.admissionWaitCeilingMs ?? workerConfig.admissionWaitCeilingMs,
      signal: attemptController.signal,
    });
    const admissionWaitedMs = Date.now() - admissionWaitStart;
    if (admissionWaitedMs > 1_000) {
      log(
        `runConversion: job ${jobId} waited ${admissionWaitedMs}ms for ${loadPlan.cost} bytes of parse-memory budget`,
        "warn",
      );
    }

    // Task #302 — post-admission watchdog: everything from source load to
    // atomic completion runs inside one closure raced against a timer. A
    // hung-but-alive phase keeps the heartbeat fresh, so the stale-lease
    // reaper never reclaims the job, and the loop's batch barrier means
    // this worker never claims again — one stuck conversion silently
    // stalls the whole queue. Admission wait (above) is intentionally
    // OUTSIDE the budget: waiting for parse memory is queued, not stuck —
    // it has its own, separate ceiling (ADMISSION_WAIT_CEILING_MS).
    // `return`s inside the closure keep their early-exit semantics (they
    // resolve the closure promise and nothing follows the race in `try`);
    // the catch/finally below observe the race result unchanged.
    const watchdogMs = ctx.watchdogMs ?? workerConfig.jobWatchdogMs;
    const phases = (async () => {

    let fileBuffer: Buffer | null =
      loadPlan.mode === "inline" ? buffer! : await loadSourceBuffer(job, loadPlan.mode);
    const parseResult = await parseQVDFile(fileBuffer, job.sourceFileType);
    // Task #412 — fingerprint the source bytes while we still hold them.
    // For standalone .qvd uploads this is the QVD's own content hash (the
    // name-collision detector compares it across same-named uploads); for
    // QVW/QVF it fingerprints the app file. An empty buffer is
    // loadSourceBuffer's honest-failure path — no fabricated fingerprint.
    const sourceSha256 =
      fileBuffer && fileBuffer.length > 0
        ? createHash("sha256").update(fileBuffer).digest("hex")
        : undefined;
    // The parse result carries copies of everything downstream needs —
    // drop the (potentially huge) source buffer and release the budget
    // before the conversion/generation phases.
    fileBuffer = null;
    releaseAdmission();

    if (!(await phaseUpdate({
      status: "converting", progress: 40,
      recordCount: parseResult.recordCount, fieldCount: parseResult.fieldCount,
      claimedAt: new Date(),
    }))) {
      log(`runConversion: lost ownership of job ${jobId} before converting; aborting`, "warn");
      return;
    }

    const mappings = parseResult.fields.map((field) => {
      // Legacy/mocked parser results may predate structured source-type
      // evidence. Re-derive it rather than crashing the worker.
      const sourceTypeMapping = field.sourceTypeMapping ?? mapQvdSourceType(field.type);
      return {
        jobId,
        sourceField: field.name,
        // Compatibility contract: this legacy column remains canonical.
        sourceType: sourceTypeMapping.canonicalType,
        targetField: field.name.replace(/[^a-zA-Z0-9_]/g, "_"),
        targetType: sourceTypeMapping.physicalPowerBIType,
        transformation: null,
        warning: null,
        sourceTypeMapping,
      };
    });
    const sourceTypeReport = buildSourceTypeReportArtifacts(
      mappings.map((mapping) => ({
        sourceField: mapping.sourceField,
        targetField: mapping.targetField,
        mapping: mapping.sourceTypeMapping,
      })),
    );
    const sourceTypeDiagnostics = sourceTypeReport.sourceTypeDiagnostics;
    // Task #553 (draft #23) — REPLACE, not append: a reaped/requeued
    // attempt re-runs this section, and plain inserts duplicated every
    // field mapping on retry. The replace is one transaction keyed to our
    // lease (same guard as phaseUpdate), so a zombie attempt that lost the
    // job writes nothing instead of interleaving rows with the new owner.
    const replacedMappings = await storage.replaceDataMappingsForJob(
      jobId,
      mappings,
      ctx.workerId
        ? { ownerWorkerId: ctx.workerId, expectedGeneration: attemptGeneration }
        : undefined,
    );
    if (replacedMappings === null) {
      const error = new ConversionLeaseLostError(jobId, "ownership_lost");
      containmentRequired = true;
      attemptController.abort(error);
      throw error;
    }

    if (!(await phaseUpdate({ status: "generating", progress: 70, claimedAt: new Date() }))) {
      log(`runConversion: lost ownership of job ${jobId} before generating; aborting`, "warn");
      return;
    }

    const outputFileName = `${parseResult.tableName || "output"}.pbix`;
    const qlikExpressions = parseResult.expressions || [];
    // Translate every Qlik expression into DAX up-front. We retain both
    // the confidence (used for the conversion-report counts below) and
    // the full translator output (used to build measure-shaped
    // Expression rows for the auto-validation generator further down,
    // so the baseline suite includes one aggregation rule per generated
    // measure on first completion).
    // Task #190: build the backing-object context (marked Date table /
    // ranking measure availability) from the SAME field mappings + expression
    // set the emitter uses, so the persisted confidence + fidelity tally
    // match the confidence the emitter produces. Phantom-reference patterns
    // promote to high confidence only when the emitter can materialize their
    // backing object.
    const backingContext: PatternContext = buildBackingObjectContext(
      mappings.map((m) => ({ targetField: m.targetField, targetType: m.targetType })),
      qlikExpressions.map((e) => e.expression),
    );
    const expressionTranslations = qlikExpressions.map((expr) => {
      const t = translateQlikToDAX(expr.expression, backingContext);
      return { name: expr.name, qlik: expr.expression, translated: t };
    });

    // Task #245 — the marked Date table's refresh-time fixed-window fallback
    // advisory is NOT computed here. It is produced authoritatively by
    // `generatePBIXFile` (the mandatory PBIX-build gate below), which scans
    // EVERY emitted measure — including ones the visual translator registers
    // onto the model that never appear in `expressionTranslations`. Re-deriving
    // it from the Qlik-expression translations alone would miss those and let a
    // materialized fixed-window Date table ship with no report advisory. It is
    // captured via the diagnostics sink and stamped onto `conversionReport`
    // just before the report is persisted (search `timeIntelligence` below).

    const mediumConfidenceCount = expressionTranslations.filter((e) => e.translated.confidence === "medium").length;
    const lowConfidenceCount = expressionTranslations.filter((e) => e.translated.confidence === "low").length;

    // Task #54: per-job tally of expression translation outcomes.
    // "Auto-translated" = high|medium confidence (the DAX in the PBIX is
    // usable as-is or with light tweaks). "Flagged" = low confidence,
    // i.e. the analyst has to rewrite. Reason keys come from the
    // [reason:KEY] tokens the translator + pattern library tag onto
    // warnings; unknown keys still get counted (better surface drift
    // than swallow it). Stamped onto the conversion report so the
    // Expressions tab can render summary tiles + per-reason breakdown
    // without re-walking the expression list client-side.
    const expressionFidelity = (() => {
      const total = expressionTranslations.length;
      let autoTranslated = 0;
      let flagged = 0;
      const flaggedReasons: Record<string, number> = {};
      for (const e of expressionTranslations) {
        // Task #54 review (round 2): partition reason tags by confidence.
        // High-confidence Task #54 pattern hits (P()/E(), set algebra,
        // top-N, alternate-state bracket) emit informational reason tags
        // alongside fully-valid DAX — those count as auto-translated.
        // Medium-confidence reasons mean the legacy detector flagged a
        // shape it could NOT auto-translate (nested P() chains, non-Sum
        // wildcard wrappers, etc.) — those need manual rewrite. Low
        // confidence is always flagged.
        const reasonKeys = extractReasonKeys(e.translated.warnings);
        const isFlagged =
          e.translated.confidence === "low" ||
          (e.translated.confidence === "medium" &&
            reasonKeys.some((k) => MANUAL_REVIEW_REASON_KEYS.has(k)));
        if (isFlagged) {
          flagged += 1;
          for (const key of reasonKeys) {
            flaggedReasons[key] = (flaggedReasons[key] || 0) + 1;
          }
        } else {
          autoTranslated += 1;
        }
      }
      return { total, autoTranslated, flagged, flaggedReasons };
    })();

    // Task #59 — compute the measure naming plan up front so the
    // conversion report shows analysts exactly what the PBIX will
    // contain (name + Display Folder per measure, with the source —
    // convention/override/default). Best-effort: a settings-load
    // failure logs at warn and falls back to the default convention
    // so the conversion still completes with sane names. Existing
    // overrides on the prior report carry forward across re-runs.
    let measureNamingBlock: ConversionReport["measureNaming"] | undefined;
    let existingOverrides: ConversionReport["measureOverrides"] | undefined;
    try {
      const meta = await loadMeasureNamingMeta();
      const conventionConfig = meta.config;
      const priorReport = (await storage.getConversionJob(jobId))?.conversionReport as ConversionReport | undefined;
      existingOverrides = priorReport?.measureOverrides && Object.keys(priorReport.measureOverrides).length > 0
        ? priorReport.measureOverrides
        : undefined;
      const sourceTableForNaming = parseResult.tableName || "Unknown";
      const planInputs = expressionTranslations.map((e) => ({
        sourceTable: sourceTableForNaming,
        originalName: e.name,
      }));
      const plan = computeMeasureNamingPlan(planInputs, conventionConfig, existingOverrides);
      measureNamingBlock = {
        convention: { configured: meta.configured, version: meta.version },
        applied: plan.map((p, idx) => ({
          originalName: p.originalName,
          sourceTable: planInputs[idx]!.sourceTable,
          name: p.name,
          ...(p.displayFolder ? { displayFolder: p.displayFolder } : {}),
          source: p.source,
          ...(p.reason ? { reason: p.reason } : {}),
        })),
      };
    } catch (err) {
      log(`runConversion: measure naming plan failed for job ${jobId}: ${(err as Error).message}`, "warn");
    }

    // Task #13: when the parser surfaced a Qlik load script (QVW/QVF only —
    // QVD headers don't carry one), analyze it for M-fidelity, stamp the
    // summary onto the conversion report, and upsert the discovered data
    // sources + dependencies so the existing dashboard-inventory and
    // migration-ordering UIs see them. Best-effort: a parser/linker failure
    // here MUST NOT block the conversion's terminal state — the partition-M
    // generator inside `generatePBIXFile` independently re-parses the same
    // script and falls back to `Table.FromRows` on its own if anything
    // explodes. Errors are logged + audited and processing continues.
    let mFidelity: ReturnType<typeof analyzeLoadScriptFidelity> | undefined;
    let modelExtensions:
      | Awaited<ReturnType<typeof import("../services/modelExtensions").analyzeModelExtensions>>
      | undefined;
    let storageModeRecommendations:
      | Awaited<
          ReturnType<
            typeof import("../services/storageModeRecommendations").recommendStorageModes
          >
        >
      | undefined;
    if (parseResult.loadScript && parseResult.loadScript.trim()) {
      try {
        const { buildQvdLookup } = await import("../services/qvdRegistryLookup");
        const qvdLookup = await buildQvdLookup();
        // Task #135 — load the QVD-materialized-Parquet lookup once
        // per conversion. Returns null when the admin opt-in is off
        // OR no QVD has been materialized yet, in which case the
        // emitter's existing placeholder path runs unchanged.
        const { buildMaterializedQvdLookup } = await import(
          "../services/qvdMaterializedRegistry"
        );
        const materializedLookup = await buildMaterializedQvdLookup().catch(() => null);
        mFidelity = analyzeLoadScriptFidelity(
          parseResult.loadScript,
          qvdLookup,
          materializedLookup ?? undefined,
          [parseResult.tableName],
        );
        // Task #388 — producer-aware guidance for placeholder QVD rows
        // (pending suggestion / producing job / creator app). Guidance is
        // report decoration: a failure here must never block conversion or
        // the data-source linking below.
        let appGuidanceEnriched = 0;
        try {
          const { enrichQvdPlaceholderGuidance } = await import(
            "../services/qvdProvenance"
          );
          appGuidanceEnriched = await attemptMutation((s) =>
            enrichQvdPlaceholderGuidance(mFidelity!, {
              storage: s,
              currentJobId: jobId,
            }),
          );
        } catch (err) {
          rethrowFatalAttemptError(err);
          log(
            `runConversion: QVD guidance enrichment failed for job ${jobId}: ${(err as Error).message}`,
            "warn",
          );
        }
        // Task #85 — model-extension detectors (incremental refresh,
        // cyclic groups, calendar islands). Behind `PBIX_MODEL_V2` so
        // existing reports / golden snapshots stay valid by default.
        // Best-effort: parser failure here MUST NOT block the
        // conversion's terminal state (mFidelity already succeeded
        // independently above).
        try {
          const { pbixModelV2Enabled } = await import("../services/featureFlags");
          if (pbixModelV2Enabled()) {
            const { analyzeModelExtensions } = await import("../services/modelExtensions");
            const { parseLoadStatements } = await import("../services/loadStatementParser");
            const { loadIncrementalRefreshDefaults } = await import(
              "../services/incrementalRefreshSettings"
            );
            const stmts = parseLoadStatements(parseResult.loadScript);
            const sheets = parseResult.qlikSheets ?? [];
            // Task #132 — seed every candidate's recommendedWindow from
            // the admin-set per-org default policy so the analyst's
            // confirmation form pre-fills with the org's chosen
            // history/incremental window. Failure here is non-fatal —
            // the detector falls back to the built-in 5y/30d default.
            let irDefaults: { historyYears: number; incrementalDays: number } | undefined;
            try {
              irDefaults = (await loadIncrementalRefreshDefaults()).policy;
            } catch (err) {
              log(
                `runConversion: incremental-refresh defaults load failed for job ${jobId}: ${(err as Error).message}`,
                "warn",
              );
            }
            modelExtensions = analyzeModelExtensions(stmts, sheets, {
              incrementalRefreshDefaults: irDefaults,
            });
            // Task #133 — surface DirectQuery / Composite recommendations
            // alongside the existing model-extension detectors. Best-effort:
            // a recommender failure must NOT block conversion (the analyst
            // can still ship the PBIX in default Import mode). The primary
            // table's record count is the only authoritative number we
            // have; sibling tables get null and default to Import per
            // policy (recommender returns `reason:no_row_count`).
            try {
              const { recommendStorageModes } = await import(
                "../services/storageModeRecommendations"
              );
              const primaryTable = parseResult.tableName;
              const recordCounts: Record<string, number | null> = {};
              if (primaryTable) recordCounts[primaryTable] = parseResult.recordCount;
              storageModeRecommendations = recommendStorageModes(stmts, {
                recordCounts,
              });
            } catch (err) {
              log(
                `runConversion: storage-mode recommendations failed for job ${jobId}: ${(err as Error).message}`,
                "warn",
              );
            }
            if (
              modelExtensions.counts.incrementalRefresh +
                modelExtensions.counts.cyclicGroups +
                modelExtensions.counts.calendarIslands >
              0
            ) {
              const extensionCounts = modelExtensions.counts;
              await attemptMutation(
                async () => true,
                () => [{
                  jobId,
                  action: "data_sources_discovered",
                  details: { op: "model_extensions_detected", ...extensionCounts },
                  ipAddress: ctx.ipAddress,
                  userAgent: ctx.userAgent,
                }],
              );
            }
          }
        } catch (err) {
          log(
            `runConversion: model-extension detection failed for job ${jobId}: ${(err as Error).message}`,
            "warn",
          );
        }
        await attemptMutation(
          (s) => linkDiscoveredDataSourcesToJob(jobId, mFidelity!, s),
          (link) => [{
            jobId, action: "data_sources_discovered",
            details: {
              tablesAnalyzed: mFidelity!.tables.length,
              real: mFidelity!.counts.real,
              placeholder: mFidelity!.counts.placeholder,
              guidanceEnriched: appGuidanceEnriched,
              dataSourcesCreated: link.created,
              dataSourcesReused: link.reused,
              dependenciesAdded: link.dependenciesAdded,
            },
            ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
          }],
        );
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(`runConversion: load-script analysis failed for job ${jobId}: ${(err as Error).message}`, "warn");
      }

      // Task #27 — mine the load script for QVD registry suggestion
      // candidates (STORE statements paired with their LOAD/SQL upstream).
      // Best-effort: a failure here MUST NOT block the conversion's
      // terminal state. Suggestions surface in the admin "Suggestions"
      // tab; dedup against existing registry rows + earlier suggestions
      // is handled inside `bulkInsertQvdRegistrySuggestions`.
      try {
        const { mineQvdSuggestions } = await import("../services/qvdSuggestionMiner");
        const candidates = mineQvdSuggestions(parseResult.loadScript, { sourceJobId: jobId });
        if (candidates.length > 0) {
          await attemptMutation(
            (s) => s.bulkInsertQvdRegistrySuggestions(candidates),
            (inserted) => inserted.length > 0 ? [{
              jobId, action: "qvd_registry_changed",
              details: {
                op: "suggestions_mined",
                mined: candidates.length,
                inserted: inserted.length,
              },
              ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
            }] : [],
          );
        }
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(`runConversion: QVD suggestion mining failed for job ${jobId}: ${(err as Error).message}`, "warn");
      }

      // Task #55 — AI fixer for expressions still flagged after the
      // legacy translator + Task #54 patterns have run. Best-effort:
      // OpenAI outage / rate limit MUST NOT block the job's terminal
      // state. The fixer no-ops cleanly when AI is not configured or
      // when the job has zero flagged expressions.
      try {
        const { generateSuggestionsForJob } = await import(
          "../services/aiExpressionFixer"
        );
        const result = await generateSuggestionsForJob(jobId, {
          persistCandidates: (candidates) =>
            attemptMutation((s) => s.bulkInsertAiDaxSuggestions(candidates)),
        });
        if (result.proposed.length > 0) {
          await attemptMutation(
            async () => true,
            () => [{
              jobId,
              action: "ai_suggestion_proposed",
              details: {
                proposed: result.proposed.length,
                flaggedConsidered: result.flaggedConsidered,
                skippedExisting: result.skippedExisting,
                rejectedByValidation: result.rejectedByValidation,
                truncated: result.truncated,
                trigger: "worker",
              },
              ipAddress: ctx.ipAddress,
              userAgent: ctx.userAgent,
            }],
          );
        }
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(
          `runConversion: AI expression fixer failed for job ${jobId}: ${(err as Error).message}`,
          "warn",
        );
      }
    }

    // Task #24 — translate Qlik visuals into Power BI Report/Layout JSON
    // and persist per-visual outcomes. Best-effort: a failure here MUST
    // NOT block the conversion's terminal state. The translator is pure
    // (no DB I/O); persistence happens via storage.createVisualMapping
    // outside the transaction.
    let visualSummary: ReturnType<typeof translateVisuals> | undefined;
    if (parseResult.qlikSheets && parseResult.qlikSheets.length > 0) {
      try {
        visualSummary = translateVisuals({
          sheets: parseResult.qlikSheets,
          tableName: parseResult.tableName || "ConvertedTable",
        });
        const inserts = outcomesToVisualMappingInserts(visualSummary.outcomes, jobId);
        await attemptMutation(
          async (s) => {
            for (const insert of inserts) await s.createVisualMapping(insert);
            return inserts.length;
          },
          () => [{
            jobId, action: "visuals_translated",
            details: {
              translated: visualSummary!.counts.translated,
              placeholder: visualSummary!.counts.placeholder,
              total: visualSummary!.counts.total,
              sheets: parseResult.qlikSheets!.length,
            },
            ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
          }],
        );
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(`runConversion: visual translation failed for job ${jobId}: ${(err as Error).message}`, "warn");
        visualSummary = undefined;
      }
    }

    // Task #57 — auto-detect Power BI relationships from the load script
    // BEFORE building the report so we can use a normal `await import()`
    // (instead of a sync `require` from inside an object-literal IIFE).
    // Best-effort: parser failure must never block the conversion's
    // terminal state. Stamped whenever a load script exists so the UI
    // renders "no relationships detected" rather than the misleading
    // "no load script available" empty state.
    let relationshipsForReport:
      | Awaited<ReturnType<typeof import("../services/relationshipDetector").detectRelationships>>
      | undefined;
    if (parseResult.loadScript && parseResult.loadScript.trim()) {
      try {
        const { detectRelationships } = await import("../services/relationshipDetector");
        relationshipsForReport = detectRelationships(parseResult.loadScript);
      } catch (err) {
        log(
          `runConversion: relationship detection failed for job ${jobId}: ${(err as Error).message}`,
          "warn",
        );
      }
    }

    // Task #60 — Section Access → RLS edge-case translator. Walks
    // every persisted Section Access rule for this job through the
    // pure translator (USER / GROUP / NTNAME / ADMIN / multi-field
    // REDUCTION / OMIT / inheritance) and stamps a per-job tally on
    // the conversion report so the Security tab can render counts
    // and the active AD-domain config without re-walking
    // `rls_mappings`. Best-effort: a settings-load or storage failure
    // here MUST NOT block the conversion's terminal state — the
    // SecurityConverter page still works against the per-rule
    // generate route.
    let sectionAccessTranslationBlock:
      | ConversionReport["sectionAccessTranslation"]
      | undefined;
    try {
      const rules = await storage.getSectionAccessRulesByJob(jobId);
      if (rules.length > 0) {
        const { loadAdDomainConfig } = await import(
          "../services/adDomainSettings"
        );
        const { translateMany, summarizeTranslations, detectedToRelationshipEdges } = await import(
          "../services/sectionAccessTranslator"
        );
        const adConfig = await loadAdDomainConfig();
        const factTable = parseResult.tableName || "SecurityTable";
        // Wire detected star-schema edges into the translator so
        // REDUCTION on a fact column with a matching dim relationship
        // gets retargeted to the dim (Power BI's auto cross-filter
        // then handles the fact-side filtering for free).
        const edges = relationshipsForReport
          ? detectedToRelationshipEdges(relationshipsForReport.detected)
          : [];
        const results = translateMany(rules, adConfig, { factTable, relationships: edges });
        const summary = summarizeTranslations(results, adConfig);
        sectionAccessTranslationBlock = {
          adDomain: summary.adDomain,
          counts: {
            total: summary.total,
            converted: summary.converted,
            needsReview: summary.needsReview,
            manualRequired: summary.manualRequired,
            incompatible: summary.incompatible,
          },
          perBranch: summary.perBranch,
          perRole: results.map((r) => ({
            roleName: r.roleName,
            tableName: r.tableName,
            branch: r.branch,
            conversionStatus: r.conversionStatus,
            confidenceScore: r.confidenceScore,
            warnings: r.warnings,
            omittedColumns: r.omittedColumns,
          })),
        };
        await attemptMutation(
          async () => true,
          () => [{
            jobId,
            action: "section_access_translated",
            details: {
              total: summary.total,
              converted: summary.converted,
              needsReview: summary.needsReview,
              manualRequired: summary.manualRequired,
              incompatible: summary.incompatible,
              adDomain: summary.adDomain.defaultDomain,
            },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          }],
        );
      }
    } catch (err) {
      rethrowFatalAttemptError(err);
      log(
        `runConversion: section access translation failed for job ${jobId}: ${(err as Error).message}`,
        "warn",
      );
    }

    // #311/#312 — pure-QVD uploads (bare .qvd → no load script): the table
    // still has a real source, the QVD itself. Probe the SAME synthesized
    // statement `generatePBIXFile` will emit so the report discloses a
    // structure-only placeholder (or a registry-bound real source) instead
    // of silently reporting zero warnings. Best-effort like the app path:
    // failure here must not block the conversion's terminal state.
    if (!mFidelity && parseResult.fieldCount > 0 && /\.qvd$/i.test(job.sourceFileName ?? "")) {
      try {
        const { buildQvdLookup } = await import("../services/qvdRegistryLookup");
        // Task #417 — a bare .qvd upload IS the QVD, so its content hash is
        // first-class identity evidence: a registry entry pinned to this
        // fingerprint binds even when a same-named file exists elsewhere.
        const qvdLookup = await buildQvdLookup(
          sourceSha256 ? { contentSha256: sourceSha256 } : undefined,
        );
        const { buildMaterializedQvdLookup } = await import(
          "../services/qvdMaterializedRegistry"
        );
        const materializedLookup = await buildMaterializedQvdLookup().catch(() => null);
        mFidelity = analyzeStatementsFidelity(
          [synthesizeQvdStatement(parseResult.tableName || "Unknown", job.sourceFileName)],
          qvdLookup,
          materializedLookup ?? undefined,
          // Task #388 — bare .qvd uploads are the standalone arrival path.
          { provenance: "standalone_upload" },
        );
        // Task #388 — standalone uploads feed the same estate knowledge as
        // in-app STOREs: the header's CreatorDoc names the producing app,
        // and a known producer job triggers the same suggestion mining its
        // own conversion would. Best-effort like everything in this branch.
        let guidanceEnriched = 0;
        try {
          const { enrichQvdPlaceholderGuidance } = await import(
            "../services/qvdProvenance"
          );
          guidanceEnriched = await attemptMutation((s) =>
            enrichQvdPlaceholderGuidance(mFidelity!, {
              storage: s,
              currentJobId: jobId,
              creatorApp: parseResult.creator,
            }),
          );
        } catch (err) {
          rethrowFatalAttemptError(err);
          log(
            `runConversion: pure-QVD guidance enrichment failed for job ${jobId}: ${(err as Error).message}`,
            "warn",
          );
        }
        await attemptMutation(
          (s) => linkDiscoveredDataSourcesToJob(jobId, mFidelity!, s),
          (link) => [{
            jobId, action: "data_sources_discovered",
            details: {
              op: "pure_qvd_synthesized",
              tablesAnalyzed: mFidelity!.tables.length,
              real: mFidelity!.counts.real,
              placeholder: mFidelity!.counts.placeholder,
              guidanceEnriched,
              dataSourcesCreated: link.created,
              dataSourcesReused: link.reused,
              dependenciesAdded: link.dependenciesAdded,
            },
            ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
          }],
        );
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(`runConversion: pure-QVD fidelity probe failed for job ${jobId}: ${(err as Error).message}`, "warn");
      }
    }

    const conversionReport: ConversionReport = {
      summary: {
        totalFields: parseResult.fieldCount,
        convertedFields: parseResult.fieldCount,
        warningsCount:
          mediumConfidenceCount +
          lowConfidenceCount +
          sourceTypeReport.unknownWarningCount +
          (mFidelity?.requiresManualReview ||
          mFidelity?.truncated ||
          (mFidelity?.parserDiagnostics?.length ?? 0) > 0
            ? 1
            : 0),
        errorsCount: lowConfidenceCount,
        recordsProcessed: parseResult.recordCount,
      },
      qvdMetadata: {
        tableName: parseResult.tableName || "Unknown",
        creator: parseResult.creator || "Unknown",
        creationTime: parseResult.creationTime || new Date().toISOString(),
        recordCount: parseResult.recordCount,
        fieldCount: parseResult.fieldCount,
        ...(parseResult.loadScript ? { loadScript: parseResult.loadScript } : {}),
        ...(sourceSha256 ? { sourceSha256 } : {}),
        // Task #24 — persist parsed Qlik sheets so the on-demand PBIX
        // re-generation path (`/api/download/:id` → `generatePBIXFile`)
        // can hydrate Report/Layout from the same source the worker used.
        // Without this, the download path would reproduce the legacy
        // empty Page 1 even though the worker already translated visuals.
        ...(parseResult.qlikSheets && parseResult.qlikSheets.length > 0
          ? { qlikSheets: parseResult.qlikSheets }
          : {}),
      },
      dataTypeMapping: sourceTypeReport.dataTypeMapping,
      ...(sourceTypeDiagnostics.unknownCount > 0 ? { sourceTypeDiagnostics } : {}),
      ...(mFidelity ? { mFidelity } : {}),
      ...(modelExtensions ? { modelExtensions } : {}),
      ...(storageModeRecommendations && storageModeRecommendations.length > 0
        ? { storageModeRecommendations }
        : {}),
      ...(relationshipsForReport ? { relationships: relationshipsForReport } : {}),
      expressionFidelity,
      ...(measureNamingBlock ? { measureNaming: measureNamingBlock } : {}),
      ...(sectionAccessTranslationBlock
        ? { sectionAccessTranslation: sectionAccessTranslationBlock }
        : {}),
      // `timeIntelligence` is stamped on post-hoc from the PBIX-build gate's
      // diagnostics (Task #245) — see the validation gate below.
      ...(existingOverrides ? { measureOverrides: existingOverrides } : {}),
      ...(visualSummary
        ? {
            visualSummary: {
              counts: visualSummary.counts,
              fallbackMeasureCount: visualSummary.fallbackMeasureCount,
              outcomes: visualSummary.outcomes.map((o) => ({
                qlikObjectId: o.qlikObjectId,
                sheetName: o.sheetName,
                title: o.title,
                qlikChartType: o.qlikChartType,
                powerbiVisualType: o.powerbiVisualType,
                status: o.status,
                confidence: o.confidence,
                ...(o.reason ? { reason: o.reason } : {}),
                notes: o.notes,
              })),
            },
          }
        : {}),
    };

    // Task #143 — Auto-confirm engine recommendations when
    // `AUTO_CONFIRM_RECOMMENDATIONS=true`. Stamps storage-mode +
    // incremental-refresh decisions onto the report BEFORE the PBIX
    // round-trip gate runs, so the conversion.ts decision passes
    // (lines 902 + 961) pick them up exactly as if the analyst had
    // submitted via the confirm-UI route. Default OFF; opt-in via env.
    // Best-effort: a failure here MUST NOT block the conversion's
    // terminal state — analyst can still confirm via the UI on the
    // resulting report.
    try {
      const { applyAutoConfirmIfEnabled } = await import(
        "../services/autoConfirmRecommendations"
      );
      const autoConfirm = await applyAutoConfirmIfEnabled(conversionReport);
      if (
        autoConfirm.enabled &&
        (autoConfirm.storageModeAutoConfirmed > 0 ||
          autoConfirm.incrementalRefreshAutoConfirmed > 0 ||
          autoConfirm.skippedNonFoldable > 0 ||
          autoConfirm.skippedNoDateColumn > 0)
      ) {
        await attemptMutation(
          async () => true,
          () => [{
            jobId,
            action: "data_sources_discovered",
            details: { op: "auto_confirm_recommendations", ...autoConfirm },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          }],
        );
      }
    } catch (err) {
      rethrowFatalAttemptError(err);
      log(
        `runConversion: auto-confirm pass failed for job ${jobId}: ${(err as Error).message}`,
        "warn",
      );
    }

    // Task #131 — mandatory PBIX round-trip validation gate. Build
    // the PBIX once on the worker so the typed
    // `validatePbixBufferWithIr` runs against every successful
    // conversion, not just downloads. Any throw escaping
    // `generatePBIXFile` here is a real failure that MUST fail the
    // job — the function's own try/catch already swallows
    // validator-internal hiccups (an unparseable PBIX byte stream
    // from a flaky validator build) and only re-throws either:
    //   (a) a typed `pbixValidationIssues`-marked error from a real
    //       `roundtrip_RT_*`/structural validation failure under the
    //       default `PBIX_RT_ENFORCE=enforce`, or
    //   (b) a writer crash (legacy or pbi-tools sidecar) that
    //       prevents PBIX assembly entirely.
    // Both classes are real reasons to fail the job, so we propagate
    // unconditionally to the outer transaction catch which marks the
    // job `failed` and audits `conversion_failed` (no
    // `completed`/`completed_unverified` row is ever written for a
    // busted PBIX). The buffer itself is discarded — actual delivery
    // to the analyst still regenerates on demand at download /
    // postprocess / visual-fidelity time so theme /
    // measure-convention overrides remain a per-request choice.
    // Operators may downgrade RT enforcement specifically (not
    // writer-crash semantics) via `PBIX_RT_ENFORCE=warn|off` for
    // narrow forensic windows; production overlays don't set it.
    {
      // Inject the freshly built conversionReport onto the in-memory
      // job so generatePBIXFile sees the same artifacts the
      // download path will see — without an extra DB round-trip.
      const validationJob = { ...job, conversionReport } as typeof job;
      // Task #135 — pass the QVD registry + materialized-Parquet lookups
      // built earlier in this conversion so the validation gate emits
      // the exact same bytes the download path will. Both lookups are
      // best-effort (worker already loaded them above; if the optional
      // load failed, fall back to undefined so the gate behaves like
      // pre-#135).
      const { buildQvdLookup: _buildQvdLookupForValidation } = await import("../services/qvdRegistryLookup");
      const { buildMaterializedQvdLookup: _buildMaterializedForValidation } = await import("../services/qvdMaterializedRegistry");
      // Task #417 — same fingerprint evidence as the fidelity probe above:
      // a bare .qvd upload's content hash is identity evidence, so the
      // validation build must resolve hash-pinned mappings exactly like
      // the stored report claims (QVW/QVF hashes are the app container —
      // never passed).
      const validationQvdLookup = await _buildQvdLookupForValidation(
        sourceSha256 && /\.qvd$/i.test(job.sourceFileName ?? "")
          ? { contentSha256: sourceSha256 }
          : undefined,
      ).catch(() => undefined);
      const validationMaterialized = (await _buildMaterializedForValidation().catch(() => null)) ?? undefined;
      // Task #245 — capture the emitter's authoritative diagnostics from this
      // mandatory build. The emitter is the ONLY place that sees every emitted
      // measure (including visual-translator-registered ones), so it decides
      // whether a fixed-window Date table was actually materialized. Stamp the
      // resulting advisory onto `conversionReport` here, BEFORE the persist
      // transaction below, so the persisted report reflects the shipped model.
      const pbixDiagnostics: PbixEmitDiagnostics = {};
      const generatedPbix = await generatePBIXFile(
        validationJob,
        undefined,
        validationQvdLookup,
        undefined,
        validationMaterialized,
        pbixDiagnostics,
      );
      const storedPbix = await getStorageAdapter().putBuffer(generatedPbix, {
        contentType: "application/vnd.ms-powerbi.pbix",
      });
      generatedPbixObjectPath = storedPbix.objectPath;
      if (pbixDiagnostics.timeIntelligence) {
        conversionReport.timeIntelligence = pbixDiagnostics.timeIntelligence;
      }
    }

    // Task #14: completion + audit + auto-validation-suite regeneration are
    // wrapped in a SINGLE storage transaction (`completeConversionJobWithSuite`)
    // so the audit chain and the suite are committed atomically with the
    // status flip. If the suite generator throws, the whole transaction
    // rolls back: status stays `generating`, lease stays held, the reaper
    // requeues, and the worker retries — readers never observe a
    // `completed` job without auto rules. The generator runs BEFORE the
    // transaction (pure, no DB) so its CPU cost doesn't extend the
    // applock window.
    // Mappings have already been persisted above (`createDataMappings`).
    // Re-read them so the rule-set reflects exactly what's in the DB
    // (covers rare insert-time normalization differences).
    const persistedMappings = await storage.getDataMappings(jobId);
    // Derive fact tables directly from the parse artifacts we already
    // hold in-memory: prefer the M-fidelity table list (multi-table
    // QVF/QVW), then fall back to the QVD's single primary table. This
    // keeps the worker self-contained — no dependency on any expressions
    // or model_analysis rows that haven't been persisted yet at
    // completion time. Operators populate those later via the
    // `/api/jobs/:id/validation-suite/regenerate` admin endpoint, which
    // includes them in the regenerated suite.
    const factTables = mFidelity?.tables.length
      ? mFidelity.tables.map((t) => t.tableName).filter((n): n is string => !!n)
      : parseResult.tableName
        ? [parseResult.tableName]
        : [];
    // Build Expression-shaped objects from the in-memory translator
    // output so the generator emits one aggregation rule per generated
    // measure at completion time (the regenerate endpoint can refresh
    // them later from persisted rows). The translator's
    // "measure" / "calculated_column" / "variable" type maps onto the
    // Expression schema's expressionType enum that
    // `generateValidationRules` filters on (`measureTypes` set:
    // aggregation / calculated_field / master_item).
    const now = new Date();
    const inMemoryExpressions: Expression[] = expressionTranslations.map((e, idx) => {
      let expressionType: ExpressionTypeEnum;
      switch (e.translated.type) {
        case "measure": expressionType = "aggregation"; break;
        case "calculated_column": expressionType = "calculated_field"; break;
        case "variable": expressionType = "script"; break;
        default: expressionType = "aggregation";
      }
      return {
        id: `inmem-${idx}`,
        jobId,
        name: e.name || `Measure_${idx + 1}`,
        qlikExpression: e.qlik,
        daxExpression: e.translated.translated,
        expressionType,
        // Task #125: mustRewrite hits route directly to manual_required.
        // The DAX is a non-runnable ERROR() placeholder; calling it
        // "needs_review" understates the situation and lets reviewers
        // approve placeholder DAX into prod.
        translationStatus: e.translated.mustRewrite
          ? "manual_required"
          : (e.translated.confidence === "high" ? "translated" : "needs_review"),
        complexity: e.translated.confidence,
        notes: e.translated.warnings.length > 0 ? e.translated.warnings.join("; ") : null,
        usageCount: 0,
        isReusable: 0,
        createdAt: now,
        updatedAt: now,
      };
    });
    const autoRules = generateValidationRules({
      job: {
        id: jobId,
        originalFileName: job.sourceFileName ?? null,
        tableName: parseResult.tableName ?? null,
      },
      mappings: persistedMappings,
      expressions: inMemoryExpressions,
      factTables,
    });

    // Task #14 acceptance (T004): suite generation is best-effort — a
    // failure MUST NOT flip the job to a terminal `failed` state.
    // Wrap the atomic completion call so transient transaction errors
    // (deadlock, connection drop, applock contention) leave the job in
    // `generating` with the lease intact; the reaper will requeue and
    // the next worker retries the whole completion.
    // Task #129 — sidecar fail-closed evaluation. If at least one
    // configured sidecar fleet is DOWN at completion time and the
    // deployment is in fail-closed mode (default in production), mark
    // this conversion `completed_unverified` instead of `completed`
    // and stamp `sidecarValidation` on the report. Best-effort: a
    // status snapshot failure must NOT wedge the completion path —
    // we degrade to the legacy `completed` behavior so a flaky
    // status query never blocks an otherwise-good conversion.
    let terminalStatus: "completed" | "completed_unverified" = "completed";
    let failClosedAuditDetails:
      | { downFleets: Array<"pbix_postprocess" | "visual_fidelity">; thresholdMs: number }
      | null = null;
    try {
      const { resolveSidecarFailCloseConfig, evaluateSidecarFleets } = await import(
        "../services/sidecarFailClose"
      );
      const cfg = resolveSidecarFailCloseConfig();
      if (cfg.failClosed) {
        const snapshot = await storage.getSidecarStatus();
        const verdict = evaluateSidecarFleets(snapshot, cfg.downThresholdMs);
        if (verdict.anyDown) {
          terminalStatus = "completed_unverified";
          failClosedAuditDetails = {
            downFleets: verdict.downFleets,
            thresholdMs: cfg.downThresholdMs,
          };
          conversionReport.sidecarValidation = {
            skipped: true,
            reason: "sidecar_fleet_down",
            downFleets: verdict.downFleets,
            decidedAt: new Date().toISOString(),
            thresholdMs: cfg.downThresholdMs,
          };
        }
      }
    } catch (failCloseErr) {
      log(
        `runConversion: sidecar fail-close eval failed for ${jobId} (${
          failCloseErr instanceof Error ? failCloseErr.message : String(failCloseErr)
        }); proceeding as 'completed'`,
        "warn",
      );
    }

    if (!generatedPbixObjectPath) {
      throw new Error("Mandatory PBIX build completed without a persisted artifact");
    }
    const completedPbixObjectPath = generatedPbixObjectPath;
    let result: Awaited<ReturnType<typeof storage.completeConversionJobWithSuite>> | undefined;
    try {
      result = await storage.completeConversionJobWithSuite({
        jobId,
        workerId: ctx.workerId ?? null,
        expectedGeneration: ctx.workerId ? attemptGeneration : undefined,
        updates: {
          status: terminalStatus, progress: 100, outputFileName,
          outputFilePath: completedPbixObjectPath,
          conversionReport, completedAt: new Date(),
          // Release lease on success
          workerId: null, claimedAt: null,
        },
        autoRules,
        audits: [
          {
            jobId,
            action:
              terminalStatus === "completed_unverified"
                ? "conversion_completed_unverified"
                : "conversion_completed",
            details: {
              recordCount: parseResult.recordCount,
              fieldCount: parseResult.fieldCount,
              ...(failClosedAuditDetails ? { sidecarValidation: failClosedAuditDetails } : {}),
            },
            ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
            userId: null, username: null,
          },
          {
            jobId, action: "validation_suite_generated",
            details: { totalRules: autoRules.length },
            ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
            userId: null, username: null,
          },
        ],
      });
      conversionCommitted = !!result;
      // Task #136 — record conversion_minutes for chargeback. Best
      // effort: any failure here is purely observability and MUST NOT
      // wedge the terminal state we just committed.
      try {
        const startedAt = job.claimedAt ?? job.createdAt ?? new Date();
        // Task #136 (review-fix #3) — monotonic minute floor: any
        // non-zero runtime records at least 1 minute so a stream of
        // sub-30s conversions cannot bypass `conversion_minutes` caps.
        const minutes = Math.max(
          1,
          Math.ceil((Date.now() - new Date(startedAt).getTime()) / 60_000),
        );
        await completedMutation((s) =>
          s.recordMeteringEvent({
            orgId: job.department ?? null,
            kind: "conversion_minutes",
            amount: minutes,
            jobId,
          }),
        );
      } catch (meteringError) {
        rethrowFatalAttemptError(meteringError);
        /* metering best-effort */
      }
      // Task #251 — completion counter + duration/queue-wait histograms.
      // Best-effort: observability only, MUST NOT wedge the committed state.
      try {
        const { incrementCounter, observeHistogram } = await import("../metrics");
        incrementCounter("vizshift_jobs_completed_total");
        if (terminalStatus === "completed_unverified") {
          incrementCounter("vizshift_conversions_completed_unverified_total");
        }
        const claimedAtMs = job.claimedAt ? new Date(job.claimedAt).getTime() : null;
        const createdAtMs = job.createdAt ? new Date(job.createdAt).getTime() : null;
        const startedMs = claimedAtMs ?? createdAtMs;
        if (startedMs != null) {
          observeHistogram(
            "vizshift_conversion_duration_seconds",
            (Date.now() - startedMs) / 1000,
          );
        }
        // queue_wait needs a real claim timestamp; skip if the job was never
        // formally claimed (defensive — the completion path always is).
        if (claimedAtMs != null && createdAtMs != null) {
          observeHistogram(
            "vizshift_queue_wait_seconds",
            (claimedAtMs - createdAtMs) / 1000,
          );
        }
      } catch {
        /* metrics best-effort */
      }
    } catch (suiteErr) {
      rethrowFatalAttemptError(suiteErr);
      // Transaction rolled back; status is still `generating`, lease still
      // held by this worker. Do NOT flip to `failed` — that would violate
      // T004's best-effort contract. Just log and return; the reaper will
      // detect the stale lease and requeue.
      log(
        `runConversion: atomic completion failed for ${jobId} (${
          suiteErr instanceof Error ? suiteErr.message : String(suiteErr)
        }); leaving in 'generating' for reaper requeue`,
        "warn",
      );
      return;
    }
    if (!result) {
      log(`runConversion: lost ownership of job ${jobId} on completion; not overwriting admin/reaper state`, "warn");
      throw new ConversionLeaseLostError(jobId, "ownership_lost");
    }
    stopHeartbeat();

    // Auto-pilot — when enabled and the job came back zero-touch ready, advance
    // it through the governed approval workflow up to the configured ceiling
    // (system actor; each move is history- + audit-logged). Best-effort: MUST
    // NOT wedge the terminal state we just committed. `applyAutopilot` self-
    // guards (disabled / not auto_ready / already at ceiling) and never throws.
    if (terminalStatus === "completed") {
      try {
        await completedMutation(async () => true);
        const { applyAutopilot } = await import("../services/autopilot");
        const outcome = await applyAutopilot(jobId, {
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          expectedGeneration: attemptGeneration,
          assertCurrentGeneration: async () => {
            await completedMutation(async () => true);
          },
          writeAudit: (audit) =>
            completedMutation(
              async () => true,
              () => [audit as Parameters<IStorage["createAuditLog"]>[0]],
            ),
        });
        if (outcome.applied) {
          log(`auto-pilot advanced job ${jobId}: ${outcome.from} → ${outcome.to}`, "info");
        }
      } catch {
        // A stale generation is fatal even though auto-pilot itself is optional.
        if (attemptController.signal.reason) {
          rethrowFatalAttemptError(attemptController.signal.reason);
        }
        /* auto-pilot best-effort */
      }
    }

    // Task #61 — enqueue the Windows postprocess sidecar so Power BI
    // Desktop can prove the PBIX actually opens, refreshes, and
    // compiles. Best-effort: a failure here MUST NOT flip the
    // conversion to `failed` (the structural pipeline already passed
    // and the analyst should still receive their PBIX). Skipped
    // entirely when no sidecar token is configured — keeps Linux-
    // only deployments quiet.
    if (process.env.POSTPROCESS_SERVICE_TOKEN) {
      try {
        await completedMutation(
          (s) => s.enqueuePbixPostprocessJob({
            jobId,
            outputFilePath: completedPbixObjectPath,
            outputFileName,
          }),
          (enqueued) => [{
            jobId,
            action: "pbix_postprocess_enqueued",
            details: { postprocessId: enqueued.id, outputFileName, attemptGeneration },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          }],
        );
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(
          `runConversion: pbix postprocess enqueue failed for ${jobId}: ${(err as Error).message}`,
          "warn",
        );
      }
    }

    // Task #62 — enqueue the Windows visual-fidelity sidecar so a
    // headless render of every Power BI page is diffed against the
    // Qlik baseline screenshots. Best-effort: a failure MUST NOT
    // wedge the conversion. Skipped entirely when no sidecar token
    // is configured (mirrors the postprocess gate).
    if (process.env.VISUAL_FIDELITY_SERVICE_TOKEN) {
      try {
        await completedMutation(
          (s) => s.enqueueVisualFidelityJob({
            jobId,
            outputFilePath: completedPbixObjectPath,
            outputFileName,
          }),
          (enqueued) => [{
            jobId,
            action: "visual_fidelity_enqueued",
            details: { fidelityId: enqueued.id, outputFileName, attemptGeneration },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          }],
        );

        // Worker-side fallback capture: by the time we reach this
        // point, the upload-time hook in routes/jobs.ts (enqueueOrRun)
        // should have already populated visual_baselines. Re-running
        // here is only a safety net for jobs created before that hook
        // existed or for watcher-ingest paths that bypass the upload
        // route. We check whether baselines already exist and skip
        // when they do; failures are best-effort.
        try {
          const existing = await completedMutation((s) =>
            s.listVisualBaselinesForJob(jobId),
          );
          if (existing.length === 0) {
            const { captureQlikBaselines } = await import(
              "../services/qlikBaselineCapture"
            );
            const adapter = getStorageAdapter();
            const candidates = await captureQlikBaselines({
              jobId,
              qlikAppId:
                (job as unknown as { qlikAppId?: string | null }).qlikAppId ?? null,
            });
            for (const c of candidates) {
              let uploadedObjectPath: string | null = null;
              try {
                await completedMutation(async (s) => {
                  const stored = await adapter.putBuffer(c.pngBytes, {
                    contentType: "image/png",
                  });
                  uploadedObjectPath = stored.objectPath;
                  return s.upsertVisualBaseline({
                    jobId,
                    sheetId: c.sheetId,
                    sheetName: c.sheetName,
                    imageObjectKey: stored.objectPath,
                    width: c.width,
                    height: c.height,
                    source: "qlik_rest",
                  });
                });
              } catch (perBaselineErr) {
                if (uploadedObjectPath) {
                  await adapter.deleteObject(uploadedObjectPath).catch((deleteError) => {
                    log(
                      `runConversion: rejected baseline cleanup failed for ${jobId}: ${(deleteError as Error).message}`,
                      "warn",
                    );
                  });
                }
                rethrowFatalAttemptError(perBaselineErr);
                log(
                  `runConversion: baseline persist failed (${c.sheetId}) for ${jobId}: ${(perBaselineErr as Error).message}`,
                  "warn",
                );
              }
            }
          }
        } catch (capErr) {
          rethrowFatalAttemptError(capErr);
          log(
            `runConversion: qlik baseline capture fallback failed for ${jobId}: ${(capErr as Error).message}`,
            "warn",
          );
        }
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(
          `runConversion: visual fidelity enqueue failed for ${jobId}: ${(err as Error).message}`,
          "warn",
        );
      }
    }

    // Task #128 — live measure-fidelity comparator. Fire-and-forget
    // after a successful conversion. The runner is itself defensive
    // (settings + endpoint gating, never throws) so the only thing we
    // need to do here is detach it from the conversion lease.
    const fidelityEnqueued = enqueueMeasureFidelityJob(async () => {
      try {
        const { runMeasureFidelity } = await import(
          "../services/measureFidelityRunner"
        );
        const outcome = await runMeasureFidelity({
          jobId,
          overrides: {
            isFatalAttemptError: isFatalConversionAttemptError,
            persistSamples: (samples) =>
              completedMutation(async (s) => {
                await s.deleteMeasureFidelitySamplesForJob(jobId);
                return s.insertMeasureFidelitySamples(samples);
              }),
          },
        });
        if (outcome.status === "ok") {
          await completedMutation(
            async () => true,
            () => [{
              jobId,
              action: "measure_fidelity_run",
              details: {
                insertedSamples: outcome.insertedSamples,
                comparedMeasures: outcome.comparedMeasures,
              },
              ipAddress: ctx.ipAddress,
              userAgent: ctx.userAgent,
            }],
          );
        } else if (outcome.status === "error") {
          log(
            `runConversion: measure-fidelity runner failed for ${jobId}: ${outcome.message}`,
            "warn",
          );
        }
      } catch (err) {
        rethrowFatalAttemptError(err);
        log(
          `runConversion: measure-fidelity runner crashed for ${jobId}: ${(err as Error).message}`,
          "warn",
        );
      }
    });
    if (!fidelityEnqueued) {
      log(
        `runConversion: measure-fidelity queue full; skipped automatic run for ${jobId}`,
        "warn",
      );
    }

    // Task #78 — emit OpenLineage RunEvent to the configured catalog
    // (Purview / Collibra / Marquez). Best-effort, fire-and-forget so
    // a slow catalog round-trip can't extend the conversion lease.
    // Skipped entirely when LINEAGE_PROVIDER is unset / 'none'.
    if (
      process.env.LINEAGE_PROVIDER &&
      process.env.LINEAGE_PROVIDER.toLowerCase() !== "none"
    ) {
      await (async () => {
        try {
          const { emitConversionLineage } = await import(
            "../services/lineage"
          );
          await emitConversionLineage(jobId, {
            isFatalAttemptError: isFatalConversionAttemptError,
            assertCurrentGeneration: () => completedMutation(async () => true),
            insertOutbox: (args) =>
              completedMutation((s) => s.insertLineageOutbox(args)),
            commitPublished: (publish, outboxId, attempts) =>
              completedMutation(async (s) => {
                await publish();
                await s.markLineageOutboxDispatched(outboxId, attempts);
              }),
            bumpAttempt: (id, attempts, error) =>
              completedMutation((s) =>
                s.bumpLineageOutboxAttempt(id, attempts, error),
              ),
            markFailed: (id, error, attempts) =>
              completedMutation((s) =>
                s.markLineageOutboxFailed(id, error, attempts),
              ),
            writeAudit: (audit) =>
              completedMutation(
                async () => true,
                () => [audit as Parameters<IStorage["createAuditLog"]>[0]],
              ),
          });
        } catch (err) {
          rethrowFatalAttemptError(err);
          log(
            `runConversion: lineage dispatch failed for ${jobId}: ${(err as Error).message}`,
            "warn",
          );
        }
      })();
    }
    })();
    if (watchdogMs > 0) {
      await raceWithWatchdog(phases, watchdogMs, jobId, attemptController);
    } else {
      await Promise.race([
        phases,
        new Promise<never>((_, reject) => {
          const rejectForAbort = () =>
            reject(
              attemptController.signal.reason ??
                new ConversionLeaseLostError(jobId, "ownership_lost"),
            );
          if (attemptController.signal.aborted) rejectForAbort();
          else attemptController.signal.addEventListener("abort", rejectForAbort, { once: true });
        }),
      ]);
    }
  } catch (error) {
    log("Conversion error: " + (error instanceof Error ? error.message : String(error)), "error");
    if (error instanceof ConversionLeaseLostError) {
      containmentRequired = true;
      throw error;
    }
    // Task #144: bounded auto-retry for transient errors (SQL blips,
    // sidecar timeouts, S3 throttles). Requeue to `pending` instead of
    // failing so the reaper / next worker tick picks it up. Counted
    // against the existing `attempt_count` so a runaway-transient job
    // eventually fails permanently. Permanent errors (parse / validation
    // / must-rewrite / round-trip gate) always fall through to fail.
    const { isTransientError } = await import("./transientErrors");
    const { workerConfig } = await import("../config");
    const { computeBackoffMs } = await import("../storage/jobs");
    // `claimNextPendingJobs` increments attempt_count on claim, so
    // job.attemptCount IS the count INCLUDING this run. Cap at
    // min(transientRetryLimit + 1, maxClaimAttempts) so original + N
    // retries never exceeds the lease-reaper's budget.
    const currentAttempts = job.attemptCount ?? 0;
    const transient = isTransientError(error);
    const budgetRemaining = currentAttempts < Math.min(
      workerConfig.transientRetryLimit + 1,
      workerConfig.maxClaimAttempts,
    );
    if (workerConfig.autoRetryEnabled && transient && budgetRemaining) {
      // Backoff prevents a "hot loop" against a struggling SQL/sidecar:
      // exponential w/ jitter on attempt_count, same formula the reaper uses.
      const backoffMs = computeBackoffMs(currentAttempts);
      const availableAt = new Date(Date.now() + backoffMs);
      const requeued = await ownedTransitionWithAudit(
        {
          status: "pending",
          progress: 0,
          errorMessage: `transient error (auto-retry ${currentAttempts}/${workerConfig.transientRetryLimit}, backoff ${backoffMs}ms): ${error instanceof Error ? error.message : String(error)}`,
          workerId: null,
          claimedAt: null,
          availableAt,
          attemptGeneration: attemptGeneration + 1,
        },
        {
          jobId,
          action: "conversion_requeued",
          details: {
            reason: "transient_error_auto_retry",
            attempt: currentAttempts,
            limit: workerConfig.transientRetryLimit,
            backoffMs,
            availableAt: availableAt.toISOString(),
            error: error instanceof Error ? error.message : String(error),
          },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
      );
      if (requeued) {
        log(
          `runConversion: transient failure on job ${jobId} (attempt ${currentAttempts}); requeued for auto-retry in ${backoffMs}ms`,
          "warn",
        );
        return;
      }
      log(
        `runConversion: transient auto-retry write rejected for job ${jobId} — falling through to permanent failure`,
        "warn",
      );
    }
    // Ownership-guarded so a force-fail (terminalReason='cancelled') from an
    // admin survives a concurrent in-flight exception in the worker.
    const wrote = await ownedTransitionWithAudit(
      {
        status: "failed", progress: 0,
        errorMessage: error instanceof Error ? error.message : "Unknown error occurred",
        terminalReason: "error",
        workerId: null, claimedAt: null,
      },
      {
        jobId, action: "conversion_failed",
        details: { error: error instanceof Error ? error.message : "Unknown error" },
        ipAddress: ctx.ipAddress, userAgent: ctx.userAgent,
      },
    );
    if (wrote) {
      // Task #251 — terminal-failure counter (best-effort observability).
      try {
        const { incrementCounter } = await import("../metrics");
        incrementCounter("vizshift_jobs_failed_terminal_total");
      } catch {
        /* metrics best-effort */
      }
    } else {
      log(`runConversion: failure write rejected — job ${jobId} no longer owned by this worker (likely admin intervention)`, "warn");
      if (ctx.workerId) {
        const leaseError = new ConversionLeaseLostError(jobId, "ownership_lost");
        containmentRequired = true;
        attemptController.abort(leaseError);
        throw leaseError;
      }
    }
    if (ctx.workerId && error instanceof ConversionJobTimeoutError) {
      containmentRequired = true;
      throw error;
    }
  } finally {
    // A fatal worker attempt may still have a non-cooperative promise alive.
    // Keep its admission charged until the isolated process is terminated;
    // releasing here could admit another large parse in the few microtasks
    // before the worker loop's fatal hook exits.
    if (!containmentRequired) releaseAdmission();
    stopHeartbeat();
    if (generatedPbixObjectPath && !conversionCommitted) {
      await getStorageAdapter().deleteObject(generatedPbixObjectPath).catch((error) => {
        log(
          `runConversion: abandoned generated PBIX cleanup failed for ${jobId}: ${(error as Error).message}`,
          "warn",
        );
      });
    }
  }
}

/**
 * Task #294 — decide HOW the source will be loaded and how many bytes of
 * parse-memory budget the job must reserve, BEFORE acquiring admission.
 *
 * - `bounded-head`: unencrypted `.qvd` in object storage. Only the XML
 *   header region is streamed (up to `qvdHeaderMaxBytes`); cost is the
 *   smaller of the file size and that bound.
 * - `full`: everything else (QVW/QVF need whole-buffer random access for
 *   zip parsing; envelope-encrypted blobs are excluded from streaming
 *   because the AES-GCM decryptor materializes the full plaintext before
 *   emitting anything AND destroying the piped decryptor stream would not
 *   propagate to the underlying source — an fd/socket leak). Encrypted
 *   blobs cost 2× their size because ciphertext + plaintext coexist
 *   transiently inside `readObject`.
 *
 * The sidecar probe is a cheap stat/HEAD; blobs are immutable so the plan
 * cannot go stale between probe and read.
 */
export async function planSourceLoad(
  job: ConversionJob,
): Promise<{ cost: number; mode: "bounded-head" | "full" }> {
  const size = job.sourceFileSize ?? 0;
  if (!job.sourceFilePath || !job.sourceFilePath.startsWith("/objects/")) {
    // Task #304: unknown/zero recorded size must not admit "for free".
    // Local-disk paths are cheap to stat() exactly; if even that fails,
    // charge the conservative floor rather than 0.
    if (size <= 0) {
      try {
        const { stat } = await import("node:fs/promises");
        const actual = job.sourceFilePath ? (await stat(job.sourceFilePath)).size : 0;
        return {
          cost: actual > 0 ? actual : workerConfig.unknownSizeFullReadCostBytes,
          mode: "full",
        };
      } catch {
        return { cost: workerConfig.unknownSizeFullReadCostBytes, mode: "full" };
      }
    }
    return { cost: size, mode: "full" };
  }
  let encrypted = true; // conservative: unknown → treat as encrypted (full read, 2× cost)
  try {
    encrypted = (await getStorageAdapter().getEnvelopeMetadata(job.sourceFilePath)) !== null;
  } catch (err) {
    log(
      `planSourceLoad: envelope probe failed for job ${job.id} (${(err as Error).message}); assuming full read`,
      "warn",
    );
  }
  if (job.sourceFileType === "qvd" && !encrypted) {
    const bound = workerConfig.qvdHeaderMaxBytes;
    return { cost: size > 0 ? Math.min(size, bound) : bound, mode: "bounded-head" };
  }
  // Task #304: full-read object blob with unknown recorded size — the
  // adapter has no cheap stat surface, so charge the conservative floor
  // instead of 0 (cost 0 admitted arbitrarily large encrypted blobs
  // "for free", bypassing the budget the admission gate exists for).
  const effective = size > 0 ? size : workerConfig.unknownSizeFullReadCostBytes;
  return { cost: encrypted ? effective * 2 : effective, mode: "full" };
}

async function loadSourceBuffer(
  job: ConversionJob,
  mode: "bounded-head" | "full",
): Promise<Buffer> {
  if (job.sourceFilePath && job.sourceFilePath.startsWith("/objects/")) {
    try {
      if (mode === "bounded-head") {
        // Task #294: unencrypted QVD — stream only the header region. The
        // adapter's unencrypted stream IS the underlying source, so the
        // early-exit destroy inside readBoundedHead is leak-safe.
        const stream = await getStorageAdapter().readObjectStream(job.sourceFilePath);
        const result = await readBoundedHead(stream, {
          maxBytes: workerConfig.qvdHeaderMaxBytes,
          terminator: "</QvdTableHeader>",
        });
        if (result.stoppedBy === "bound") {
          // Honest verdict about the FILE (not a storage blip): the header
          // terminator never appeared within the bound. Must propagate —
          // the warn→empty-buffer fallback below is only for read errors.
          throw new QvdParseError(
            "header_too_large",
            `Unable to parse Qlik source: no QVD table header terminator was found within the first ${workerConfig.qvdHeaderMaxBytes} bytes (QVD_HEADER_MAX_BYTES). The file is either not a valid QVD or its header exceeds the configured bound.`,
          );
        }
        // `terminator` → exactly the header region; `eof` → the whole (small)
        // file, which parseQVDFile handles via its honest no_header/QVF paths.
        return result.head;
      }
      return await getStorageAdapter().readObject(job.sourceFilePath);
    } catch (err) {
      if (err instanceof QvdParseError) throw err;
      log(`Failed to load source for job ${job.id} from storage: ${(err as Error).message}`, "warn");
    }
  }
  // No readable source bytes: the storage read above failed, or this is a
  // legacy job that predates storage persistence. Return an empty buffer —
  // parseQVDFile now FAILS the job honestly on unreadable input (it no longer
  // fabricates a mock schema), so the job surfaces a clear parse error inside
  // the guarded conversion try/catch instead of a fake PBIX (patient-safety
  // honesty policy).
  log(`loadSourceBuffer: no readable source bytes for job ${job.id}; conversion will fail honestly`, "warn");
  return Buffer.alloc(0);
}
