import type { Express, Request, Response } from "express";
import os from "node:os";
import { z } from "zod";
import type { PreflightReport } from "@shared/preflight";
import type { QvdUpstreamKind } from "@shared/schema";
import { appendAuditLog } from "../../audit/chain";
import { synthesizeQvdStatement } from "../../conversion";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler, isDbUnreachableError } from "../../middleware/errorHandler";
import { runConnectionPreflight } from "../../services/connectionPreflight";
import { logSafeError, summarizeErrorForLog } from "../../services/logSafeError";
import {
  buildExternalQueryContext,
  createParameterRegistry,
  emitPowerQueryM,
  type QvdRegistryHit,
} from "../../services/powerQueryEmitter";
import {
  fingerprintFor,
  getProbeCredentialFor,
  hasProbeCredential,
} from "../../services/qvdProbeCredentials";
import {
  identityField,
  qvdUpstreamConfigSchema,
  qvdUpstreamKinds,
  validateUpstreamConfig,
  type QvdUpstreamConfig,
} from "../../services/qvdRegistry";
import { defaultDbProbe } from "../../services/qvdRegistryDbProbe";
import { storage } from "../../storage";
import {
  auditedRegistryMutation,
  currentActor,
  reject,
  registryAuditPayload,
  type ProbeCredentialImpact,
} from "./shared";

const retargetPreviewSchema = z.object({
  upstreamKind: z.enum(qvdUpstreamKinds),
  upstreamConfig: qvdUpstreamConfigSchema,
});

const PREFLIGHT_MAX_CONCURRENT = 3;
let activePreflightRuns = 0;

const SQL_ENDPOINT_KINDS: ReadonlySet<string> = new Set([
  "sql_server",
  "fabric_warehouse",
  "postgres",
  "mysql",
]);
const BULK_RETARGET_CAP = 200;

const bulkRetargetSchema = z.object({
  fromKind: z.enum(qvdUpstreamKinds),
  fromServer: z.string().min(1),
  target: z.object({
    upstreamKind: z.enum(qvdUpstreamKinds),
    server: identityField("target.server"),
    databaseMap: z
      .record(z.string().max(256), identityField("databaseMap value"))
      .optional(),
  }),
  confirm: z.boolean().optional().default(false),
  expectedIds: z.array(z.string()).max(BULK_RETARGET_CAP).optional(),
});

export function registerQvdRegistryRetargetRoutes(app: Express): void {
  app.post(
    "/api/admin/qvd-registry/:id/preview-retarget",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = retargetPreviewSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const cfgCheck = validateUpstreamConfig(parsed.data.upstreamKind, parsed.data.upstreamConfig);
      if (!cfgCheck.ok) return reject(res, 400, cfgCheck.error);
      const entry = await storage.getQvdRegistryEntry(String(req.params.id));
      if (!entry) return reject(res, 404, "registry entry not found");
      const pattern = entry.filenamePattern;
      const sampleFile = pattern.includes("*") ? pattern.replace("*", "sample") : pattern;
      const tableName =
        sampleFile.replace(/\.qvd$/i, "").replace(/[^A-Za-z0-9_]/g, "_") || "SampleTable";
      const emitFor = (kind: QvdUpstreamKind, cfg: QvdUpstreamConfig) => {
        const reg = createParameterRegistry();
        const stmt = synthesizeQvdStatement(tableName, sampleFile);
        const context = buildExternalQueryContext([stmt]);
        const emitted = emitPowerQueryM(stmt, reg, () => ({
          upstreamKind: kind,
          upstreamConfig: cfg,
        }) as QvdRegistryHit, {
          externalQueryNameCounts: context.nameCounts,
          externalQueryDependencyIssues: context.dependencyIssues,
          compositionDecision: context.compositionDecisions.get(stmt),
        });
        return {
          upstreamKind: kind,
          m: emitted.m,
          fidelity: emitted.fidelity,
          ...(emitted.reason ? { reason: emitted.reason } : {}),
          requiresManualReview: emitted.fidelity !== "real",
          diagnostics:
            emitted.fidelity !== "real" && emitted.reason
              ? [{ code: emitted.reason, requiresManualReview: true }]
              : [],
          parametersUsed: emitted.parametersUsed,
          parameters: reg.list(),
        };
      };
      try {
        res.json({
          sampleFile,
          before: emitFor(
            entry.upstreamKind as QvdUpstreamKind,
            (entry.upstreamConfig ?? {}) as QvdUpstreamConfig,
          ),
          after: emitFor(parsed.data.upstreamKind, parsed.data.upstreamConfig),
        });
      } catch (err) {
        console.error(
          "[qvdRegistry] retarget preview emission failed:",
          summarizeErrorForLog(err),
        );
        return reject(
          res,
          422,
          "Could not generate the retarget preview for this configuration.",
          "RETARGET_PREVIEW_FAILED",
        );
      }
    }),
  );

  app.post(
    "/api/admin/qvd-registry/:id/preflight",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const entry = await storage.getQvdRegistryEntry(String(req.params.id));
      if (!entry) return reject(res, 404, "registry entry not found");
      if (activePreflightRuns >= PREFLIGHT_MAX_CONCURRENT) {
        return reject(
          res,
          429,
          `${PREFLIGHT_MAX_CONCURRENT} preflight checks are already running — wait a few seconds for one to finish, then re-run`,
        );
      }
      activePreflightRuns++;
      try {
        const run = await runConnectionPreflight(
          entry.upstreamKind as QvdUpstreamKind,
          (entry.upstreamConfig ?? {}) as QvdUpstreamConfig,
          {
            getCredentials: getProbeCredentialFor,
            dbProbe: defaultDbProbe,
          },
        );
        const report: PreflightReport = {
          ...run,
          environment: {
            appHost: os.hostname(),
            runBy: currentActor(req).username,
          },
        };
        await appendAuditLog(
          registryAuditPayload(req, {
            op: "preflight_run",
            id: entry.id,
            pattern: entry.filenamePattern,
            kind: entry.upstreamKind,
            overall: report.overall.key,
            stages: report.stages.map((s) => `${s.stage}=${s.status}`).join(" "),
          }),
        );
        res.json({
          entry: { id: entry.id, filenamePattern: entry.filenamePattern },
          report,
        });
      } finally {
        activePreflightRuns--;
      }
    }),
  );

  app.post(
    "/api/admin/qvd-registry/bulk-retarget",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = bulkRetargetSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const { fromKind, fromServer, target, confirm } = parsed.data;
      if (!SQL_ENDPOINT_KINDS.has(fromKind) || !SQL_ENDPOINT_KINDS.has(target.upstreamKind)) {
        return reject(
          res,
          400,
          "bulk retarget supports SQL-endpoint kinds only (sql_server, fabric_warehouse, postgres, mysql)",
        );
      }
      const all = await storage.listQvdRegistry();
      const matched = all.filter(
        (e) =>
          e.upstreamKind === fromKind &&
          (((e.upstreamConfig ?? {}) as QvdUpstreamConfig).server ?? "").toLowerCase() ===
            fromServer.toLowerCase(),
      );
      if (matched.length === 0) {
        return reject(res, 404, `no registry entries with kind ${fromKind} on server "${fromServer}"`);
      }
      if (matched.length > BULK_RETARGET_CAP) {
        return reject(
          res,
          400,
          `bulk retarget matched ${matched.length} entries (cap ${BULK_RETARGET_CAP}) — narrow the server`,
        );
      }
      const changes = matched.map((e) => {
        const cfg = (e.upstreamConfig ?? {}) as QvdUpstreamConfig;
        const oldDb = cfg.database ?? "";
        const newCfg: QvdUpstreamConfig = {
          ...cfg,
          server: target.server,
          database: target.databaseMap?.[oldDb] ?? cfg.database,
        };
        const presence = validateUpstreamConfig(target.upstreamKind, newCfg);
        const shape = qvdUpstreamConfigSchema.safeParse(newCfg);
        const valid = presence.ok && shape.success;
        const error = !presence.ok
          ? presence.error
          : !shape.success
            ? shape.error.issues[0]?.message
            : undefined;
        return {
          id: e.id,
          pattern: e.filenamePattern,
          before: { server: cfg.server, database: cfg.database },
          after: { server: newCfg.server, database: newCfg.database },
          newCfg,
          valid,
          error,
        };
      });
      const invalid = changes.filter((c) => !c.valid);
      const distinctDatabases = Array.from(
        new Set(
          matched.map((e) => ((e.upstreamConfig ?? {}) as QvdUpstreamConfig).database ?? ""),
        ),
      ).filter(Boolean);
      let probeCredential: ProbeCredentialImpact | null = null;
      try {
        probeCredential = await probeCredentialImpactFor(
          fromKind,
          { server: fromServer },
          target.upstreamKind,
          { server: target.server },
        );
      } catch (err) {
        console.error("[qvdRegistry] bulk probe-credential impact check failed:", logSafeError(err));
      }
      if (!confirm) {
        return res.json({
          dryRun: true,
          matched: matched.length,
          distinctDatabases,
          changes: changes.map(({ newCfg: _n, ...rest }) => rest),
          ...(probeCredential ? { probeCredential } : {}),
        });
      }
      if (invalid.length > 0) {
        return reject(
          res,
          400,
          `refusing to apply: ${invalid.length} entr${invalid.length === 1 ? "y" : "ies"} would become invalid (${invalid[0].error})`,
        );
      }
      if (parsed.data.expectedIds) {
        const want = new Set(parsed.data.expectedIds);
        const got = new Set(changes.map((c) => c.id));
        const same =
          want.size === got.size && Array.from(got).every((id) => want.has(id));
        if (!same) {
          return reject(
            res,
            409,
            "registry changed since the preview — the matched entries no longer equal the reviewed plan; re-run the bulk preview",
          );
        }
      }
      const appliedIds: string[] = [];
      let rebindAutoDismissed = 0;
      const auditBulk = (extra: Record<string, unknown>) =>
        appendAuditLog(
          registryAuditPayload(req, {
            op: "bulk_retarget",
            from: { kind: fromKind, server: fromServer },
            to: { kind: target.upstreamKind, server: target.server },
            ...(target.databaseMap && Object.keys(target.databaseMap).length > 0
              ? { databaseMap: target.databaseMap }
              : {}),
            matched: matched.length,
            count: appliedIds.length,
            ids: appliedIds.slice(0, 50),
            ...(rebindAutoDismissed > 0 ? { rebindAutoDismissed } : {}),
            ...(probeCredential?.credentialLost ? { probeCredentialLost: true } : {}),
            ...extra,
          }),
        );
      try {
        for (let entryIndex = 0; entryIndex < changes.length; entryIndex++) {
          const c = changes[entryIndex];
          const applied = await auditedRegistryMutation(
            req,
            async (s) => {
              const row = await s.updateQvdRegistryEntry(c.id, {
                upstreamKind: target.upstreamKind,
                upstreamConfig: c.newCfg,
              });
              if (!row) return null;
              const dismissed = await s.dismissPendingRebindSuggestionsForRegistry(
                c.id,
                currentActor(req).username,
              );
              return { row, dismissed };
            },
            (result) => result ? {
              op: "bulk_retarget",
              scope: "entry",
              entry: { index: entryIndex, id: c.id },
              from: { kind: fromKind, server: fromServer },
              to: { kind: target.upstreamKind, server: target.server },
              ...(result.dismissed > 0 ? { rebindAutoDismissed: result.dismissed } : {}),
            } : null,
          );
          if (!applied) continue;
          appliedIds.push(c.id);
          rebindAutoDismissed += applied.dismissed;
        }
      } catch (err) {
        const dbDown = err instanceof Error && isDbUnreachableError(err);
        try {
          await auditBulk({
            partial: true,
            failureReason: "entry_update_failed",
            dbUnreachable: dbDown,
          });
        } catch (auditErr) {
          console.error("[qvdRegistry] bulk retarget partial-failure audit failed:", logSafeError(auditErr));
        }
        console.error("[qvdRegistry] bulk retarget stopped partway:", logSafeError(err));
        const reason = dbDown
          ? "the database became unreachable mid-apply"
          : "an entry update failed";
        res.status(dbDown ? 503 : 500).json({
          error: `bulk retarget stopped after ${appliedIds.length} of ${changes.length} entries: ${reason}. Entries already moved kept the new target — re-run the bulk preview to retarget the remainder.`,
          code: "BULK_RETARGET_PARTIAL",
          applied: appliedIds.length,
          planned: changes.length,
          appliedIds: appliedIds.slice(0, 50),
        });
        return;
      }
      try {
        await auditBulk({});
      } catch (err) {
        console.error(
          "[qvdRegistry] bulk retarget summary audit failed after entries committed:",
          logSafeError(err),
        );
        res.status(500).json({
          error: `bulk retarget applied ${appliedIds.length} of ${changes.length} entries, and those entries remain committed, but the final summary audit could not be recorded.`,
          code: "BULK_RETARGET_SUMMARY_AUDIT_FAILED",
          updated: appliedIds.length,
          planned: changes.length,
          appliedIds: appliedIds.slice(0, 50),
          rebindAutoDismissed,
          ...(probeCredential ? { probeCredential } : {}),
        });
        return;
      }
      res.json({
        updated: appliedIds.length,
        rebindAutoDismissed,
        ...(probeCredential ? { probeCredential } : {}),
      });
    }),
  );
}

export async function probeCredentialImpactFor(
  fromKind: QvdUpstreamKind,
  fromCfg: QvdUpstreamConfig,
  toKind: QvdUpstreamKind,
  toCfg: QvdUpstreamConfig,
): Promise<ProbeCredentialImpact | null> {
  const previousFingerprint = fingerprintFor(fromKind, fromCfg);
  const newFingerprint = fingerprintFor(toKind, toCfg);
  if (previousFingerprint === newFingerprint) return null;
  const [previousHadCredential, newHasCredential] = await Promise.all([
    previousFingerprint ? hasProbeCredential(previousFingerprint) : Promise.resolve(false),
    newFingerprint ? hasProbeCredential(newFingerprint) : Promise.resolve(false),
  ]);
  const credentialLost =
    previousHadCredential && !newHasCredential && newFingerprint !== null;
  return {
    previousFingerprint,
    newFingerprint,
    previousHadCredential,
    newHasCredential,
    credentialLost,
    carryEligible: credentialLost && fromKind === toKind,
  };
}