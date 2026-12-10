/**
 * Task #78 — OpenLineage exporter (provider factory + dispatcher).
 *
 * Public API:
 *   - `emitConversionLineage(jobId)` — best-effort, never throws.
 *     Builds the RunEvent from the job + dependency tables, persists
 *     it to `lineage_dispatch_outbox`, attempts dispatch with
 *     exponential backoff, writes `lineage_emitted` /
 *     `lineage_dispatch_failed` to the audit chain.
 *   - `resolveProviderName()` / `createProvider()` — used by the
 *     backfill script + tests.
 *   - `buildRunEventForJob()` — exposed for the backfill script and
 *     for ad-hoc operator preview from the admin shell.
 *
 * Provider selection is `LINEAGE_PROVIDER` (`purview|collibra|marquez|none`,
 * default `none`). All dispatch is fire-and-forget from the worker —
 * `runConversion` awaits an inner `.catch(() => {})` so a 30-second
 * Purview round-trip can't extend the conversion lease.
 */
import { log } from "../../index";
import { appendAuditLog } from "../../audit/chain";
import { storage } from "../../storage";
import {
  buildRunEvent,
  dataSourceToNamespace,
  detectNamespaceConflicts,
  type DatasetField,
  type DatasetInput,
  type RunEvent,
} from "./facets";
import { LineageEmitError, type LineageProvider } from "./provider";
import { MarquezProvider } from "./marquez";
import {
  PurviewProvider,
  createAadClientCredentialsTokenProvider,
} from "./purview";
import { CollibraProvider } from "./collibra";
import { getSecretSync } from "../secrets/provider";
import {
  insertOutboxRow,
  markDispatched,
  markFailed,
  bumpAttempt,
  alreadyDispatched,
  type OutboxRow,
} from "./outbox";

export type LineageProviderName = "purview" | "collibra" | "marquez" | "none";

export function resolveProviderName(): LineageProviderName {
  const raw = (process.env.LINEAGE_PROVIDER ?? "none").toLowerCase();
  if (raw === "purview" || raw === "collibra" || raw === "marquez") return raw;
  return "none";
}

export function createProvider(
  name: LineageProviderName = resolveProviderName(),
): LineageProvider | null {
  switch (name) {
    case "marquez": {
      const url = process.env.MARQUEZ_URL;
      if (!url) return null;
      return new MarquezProvider({
        url,
        token: process.env.MARQUEZ_TOKEN,
      });
    }
    case "purview": {
      const accountUrl = process.env.PURVIEW_ACCOUNT_URL;
      const tenantId = process.env.AZURE_TENANT_ID;
      const clientId = process.env.AZURE_CLIENT_ID;
      const clientSecret = getSecretSync("AZURE_CLIENT_SECRET");
      if (!accountUrl || !tenantId || !clientId || !clientSecret) {
        return null;
      }
      return new PurviewProvider({
        accountUrl,
        tokenProvider: createAadClientCredentialsTokenProvider({
          tenantId,
          clientId,
          clientSecret,
        }),
      });
    }
    case "collibra": {
      const baseUrl = process.env.COLLIBRA_BASE_URL;
      const token = process.env.COLLIBRA_TOKEN;
      if (!baseUrl || !token) return null;
      return new CollibraProvider({ baseUrl, token });
    }
    case "none":
    default:
      return null;
  }
}

/**
 * Build the RunEvent payload for a single conversion job. Walks
 * `dependencies` + `data_sources` to produce the input dataset list.
 * Returns `null` if the job is missing.
 */
export async function buildRunEventForJob(jobId: string): Promise<RunEvent | null> {
  const job = await storage.getConversionJob(jobId);
  if (!job) return null;
  const ns = process.env.LINEAGE_NAMESPACE ?? "vizshift";

  const deps = await storage.getDependenciesByJob(jobId);
  const sourceCache = new Map<string, Awaited<ReturnType<typeof storage.getDataSource>>>();
  for (const d of deps) {
    if (!sourceCache.has(d.dataSourceId)) {
      sourceCache.set(d.dataSourceId, await storage.getDataSource(d.dataSourceId));
    }
  }
  // Aggregate field-level schema from `data_lineage` per upstream
  // (sourceTable, sourceField) so the catalog gets a real schemaFacet
  // rather than a name-only stub. De-dupes within a single input
  // because the same field can appear via multiple downstream
  // transformations.
  const lineageRows = await storage.getDataLineage(jobId).catch(() => []);
  const fieldsBySourceTable = new Map<string, Map<string, DatasetField>>();
  for (const r of lineageRows) {
    if (!r.sourceField) continue;
    let m = fieldsBySourceTable.get(r.sourceTable);
    if (!m) {
      m = new Map();
      fieldsBySourceTable.set(r.sourceTable, m);
    }
    if (!m.has(r.sourceField)) {
      m.set(r.sourceField, {
        name: r.sourceField,
        type: r.sourceType ?? "unknown",
      });
    }
  }

  const inputs: DatasetInput[] = deps.flatMap((d) => {
    const src = sourceCache.get(d.dataSourceId);
    if (!src) return [];
    const datasetName = d.tableName ?? src.name;
    const fieldMap = fieldsBySourceTable.get(datasetName);
    return [
      {
        namespace: dataSourceToNamespace(src.type, src.host, src.database),
        name: datasetName,
        sql: d.queryText ?? undefined,
        fields: fieldMap ? Array.from(fieldMap.values()) : undefined,
      },
    ];
  });

  const completedAt = (job.completedAt ?? new Date()).toISOString();
  const startedAt = (job.createdAt ?? new Date()).toISOString();
  const reportBase = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "");
  return buildRunEvent({
    runId: job.id,
    jobNamespace: ns,
    conversionJobId: job.id,
    conversionJobName: job.name,
    conversionReportUrl: reportBase ? `${reportBase}/jobs/${job.id}` : undefined,
    status: job.status === "completed" ? "completed" : "failed",
    inputs,
    output: {
      namespace: job.workspaceTarget
        ? `powerbi://workspace/${job.workspaceTarget}`
        : `powerbi://workspace/unknown`,
      name: job.outputFileName ?? `${job.name}.pbix`,
    },
    startedAt,
    completedAt,
  });
}

export interface DispatchOptions {
  maxAttempts?: number;
  baseBackoffMs?: number;
  /** Test seam — overrides factory resolution. */
  provider?: LineageProvider | null;
  /** Worker seam: fail when the completing generation is no longer current. */
  assertCurrentGeneration?: () => Promise<unknown>;
  /** Hold the terminal-generation fence across the external publication. */
  runGuardedPublish?: <T>(publish: () => Promise<T>) => Promise<T>;
  insertOutbox?: (args: {
    runId: string;
    jobId: string | null;
    provider: string;
    payload: unknown;
  }) => Promise<OutboxRow>;
  commitPublished?: (
    publish: () => Promise<void>,
    outboxId: string,
    attempts: number,
  ) => Promise<void>;
  bumpAttempt?: (id: string, attempts: number, error: string) => Promise<void>;
  markFailed?: (id: string, error: string, attempts: number) => Promise<void>;
  isFatalAttemptError?: (error: unknown) => boolean;
  writeAudit?: (payload: Parameters<typeof appendAuditLog>[0]) => Promise<unknown>;
}

async function writeLineageAudit(
  opts: DispatchOptions,
  payload: Parameters<typeof appendAuditLog>[0],
  context: string,
): Promise<void> {
  try {
    await (opts.writeAudit ?? appendAuditLog)(payload);
  } catch (error) {
    if (opts.isFatalAttemptError?.(error)) throw error;
    log(`lineage: ${context} audit failed (best-effort): ${(error as Error).message}`, "warn");
  }
}

export interface DispatchResult {
  outboxId: string | null;
  provider: string;
  status: "dispatched" | "failed" | "skipped";
  attempts: number;
}

/**
 * Persist + dispatch with exponential backoff. Never throws.
 * Audit row written best-effort outside the dispatch loop.
 */
export async function emitConversionLineage(
  jobId: string,
  opts: DispatchOptions = {},
): Promise<DispatchResult> {
  const provider =
    opts.provider !== undefined ? opts.provider : createProvider();
  if (!provider) {
    return { outboxId: null, provider: "none", status: "skipped", attempts: 0 };
  }

  let event: RunEvent | null;
  try {
    event = await buildRunEventForJob(jobId);
  } catch (err) {
    if (opts.isFatalAttemptError?.(err)) throw err;
    log(
      `lineage: build event failed for ${jobId}: ${(err as Error).message}`,
      "warn",
    );
    await writeLineageAudit(opts, {
      jobId,
      action: "lineage_dispatch_failed",
      details: {
        provider: provider.name,
        phase: "build_event",
        error: ((err as Error).message ?? "unknown").slice(0, 500),
      },
      ipAddress: null,
      userAgent: null,
      userId: null,
      username: null,
    }, "build-event failure");
    return { outboxId: null, provider: provider.name, status: "failed", attempts: 0 };
  }
  if (!event) {
    return { outboxId: null, provider: provider.name, status: "skipped", attempts: 0 };
  }

  // Idempotency guard — a worker retry / backfill rerun must not
  // re-emit a RunEvent that already landed successfully in the
  // catalog. Outbox is the authoritative source of truth.
  try {
    if (await alreadyDispatched(event.run.runId, provider.name)) {
      return {
        outboxId: null,
        provider: provider.name,
        status: "skipped",
        attempts: 0,
      };
    }
  } catch (err) {
    if (opts.isFatalAttemptError?.(err)) throw err;
    log(
      `lineage: alreadyDispatched check failed for ${jobId}: ${(err as Error).message}`,
      "warn",
    );
    // Fall through — better to risk a duplicate than to drop the event.
  }

  // Detect (namespace, name) collisions across inputs — recoverable
  // but the operator wants to know because the catalog will silently
  // merge them. We continue with dispatch; the conflict list rides on
  // the audit row.
  const namespaceConflicts = detectNamespaceConflicts(event.inputs);

  let row;
  try {
    await opts.assertCurrentGeneration?.();
    row = await (opts.insertOutbox ?? insertOutboxRow)({
      runId: event.run.runId,
      jobId,
      provider: provider.name,
      payload: event,
    });
  } catch (err) {
    log(
      `lineage: outbox insert failed for ${jobId}: ${(err as Error).message}`,
      "warn",
    );
    await writeLineageAudit(opts, {
      jobId,
      action: "lineage_dispatch_failed",
      details: {
        provider: provider.name,
        phase: "outbox_insert",
        runId: event.run.runId,
        error: ((err as Error).message ?? "unknown").slice(0, 500),
      },
      ipAddress: null,
      userAgent: null,
      userId: null,
      username: null,
    }, "outbox-insert failure");
    return { outboxId: null, provider: provider.name, status: "failed", attempts: 0 };
  }

  const maxAttempts = opts.maxAttempts ?? 3;
  const baseBackoffMs = opts.baseBackoffMs ?? 500;
  let attempts = 0;
  let lastErr: Error | null = null;

  while (attempts < maxAttempts) {
    attempts += 1;
    try {
      await opts.assertCurrentGeneration?.();
      if (opts.commitPublished) {
        await opts.commitPublished(
          () => provider.emit(event),
          row.id,
          attempts,
        );
      } else if (opts.runGuardedPublish) {
        await opts.runGuardedPublish(() => provider.emit(event));
        await markDispatched(row.id, attempts);
      } else {
        await provider.emit(event);
        await markDispatched(row.id, attempts);
      }
      await writeLineageAudit(opts, {
        jobId,
        action: "lineage_emitted",
        details: {
          provider: provider.name,
          runId: event.run.runId,
          attempts,
          outboxId: row.id,
          ...(namespaceConflicts.length > 0
            ? { namespaceConflicts }
            : {}),
        },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: null,
      }, "dispatch success");
      return {
        outboxId: row.id,
        provider: provider.name,
        status: "dispatched",
        attempts,
      };
    } catch (err) {
      if (opts.isFatalAttemptError?.(err)) throw err;
      lastErr = err as Error;
      const retriable = err instanceof LineageEmitError ? err.retriable : true;
      if (!retriable || attempts >= maxAttempts) break;
      try {
        await (opts.bumpAttempt ?? bumpAttempt)(row.id, attempts, lastErr.message);
      } catch (error) {
        if (opts.isFatalAttemptError?.(error)) throw error;
        /* swallowed — best-effort */
      }
      await new Promise((r) => setTimeout(r, baseBackoffMs * 2 ** (attempts - 1)));
    }
  }

  try {
    await (opts.markFailed ?? markFailed)(
      row.id,
      lastErr?.message ?? "unknown",
      attempts,
    );
  } catch (error) {
    if (opts.isFatalAttemptError?.(error)) throw error;
    /* swallowed */
  }
  await writeLineageAudit(opts, {
    jobId,
    action: "lineage_dispatch_failed",
    details: {
      provider: provider.name,
      runId: event.run.runId,
      attempts,
      outboxId: row.id,
      error: (lastErr?.message ?? "unknown").slice(0, 500),
    },
    ipAddress: null,
    userAgent: null,
    userId: null,
    username: null,
  }, "dispatch failure");
  return { outboxId: row.id, provider: provider.name, status: "failed", attempts };
}
