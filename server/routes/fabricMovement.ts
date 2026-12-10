/**
 * Task #469 — VizShift-driven Fabric data movement (admin surface).
 *
 *   GET    /api/admin/fabric-movement                 — status snapshot (admin)
 *   GET    /api/admin/fabric-movement/throttle-observations — raw evidence of real
 *                                                       Microsoft throttles + comparison
 *                                                       against the retry path (Task #513)
 *   GET    /api/admin/fabric-movement/export          — per-mapping movement-definition
 *                                                       bundle download (any session;
 *                                                       audited file_downloaded)
 *   PUT    /api/admin/fabric-movement/config          — workspace / lakehouse / enabled
 *   PUT    /api/admin/fabric-movement/credential      — Entra SP for the Fabric API
 *   DELETE /api/admin/fabric-movement/credential
 *   POST   /api/admin/fabric-movement/check-access    — read-only workspace-access
 *                                                       pre-flight with the stored SP
 *   POST   /api/admin/fabric-movement/items           — create the Copy job item
 *   POST   /api/admin/fabric-movement/items/bulk-create — create every supported
 *                                                       not-yet-created mapping (Task #492)
 *   POST   /api/admin/fabric-movement/items/bulk-run  — run every created idle
 *                                                       mapping (Task #492)
 *   POST   /api/admin/fabric-movement/items/:mappingId/run     — run on demand
 *   POST   /api/admin/fabric-movement/items/:mappingId/status  — poll run + binding
 *                                                       (body {statusOnly:true} skips
 *                                                       the binding re-read)
 *   POST   /api/admin/fabric-movement/items/:mappingId/verify  — arrival verification:
 *                                                       count rows in the suggested
 *                                                       destination table (Task #491)
 *
 * Honesty contract (the whole point of this surface):
 *  - Nothing is ever reported "moved" without a job-instance id AND a
 *    Completed status read back from Microsoft's API.
 *  - Fabric/Entra failures surface verbatim (PEM-scrubbed) — no paraphrase.
 *  - Created items carry ONLY the minimal documented definition; the
 *    one-time source binding happens in the Fabric UI and is VERIFIED via
 *    getDefinition (bound / unbound / unknown), never assumed.
 *  - Credentials for the DATA SOURCES never enter VizShift at all — they
 *    live in customer-owned Fabric connections.
 *  - Verification (Task #491) compares a real COUNT_BIG(*) from the
 *    lakehouse SQL analytics endpoint against the converted QVD copy's
 *    header count — a row-count parity check, stated as exactly that. The
 *    counted table is the landing spec's SUGGESTED name (the Copy job's
 *    bound destination is not readable), verdicts are keyed to the exact
 *    job instance they checked, and "unverifiable" always carries a
 *    reason code from the fixed shared vocabulary. Raw driver error text
 *    stays on the admin surface — the export bundle gets sanitized
 *    verdicts only (probe-message export boundary).
 *
 * Every mutation lands on the tamper-evident audit chain as
 * `qvd_registry_changed` with a `movement_*` details.op variant (see
 * docs/audit-integrity.md; a new action would be a 4-place CHECK lockstep).
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole, getEffectiveUser } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { getClientInfo } from "./clientInfo";
import {
  buildMovementBundle,
  buildMovementDefinition,
  movementSupportFor,
  movementDisplayName,
  movementKindLabel,
  MINIMAL_COPY_JOB_CONTENT,
  FABRIC_MOVEMENT_DOC_VERIFIED_ON,
  FABRIC_MOVEMENT_DOC_PAGES,
  type MovementLandingFacts,
  type MovementVerificationRecord,
  MOVEMENT_THROTTLED_RESULT_SENTENCE,
} from "@shared/fabricMovement";
import { FABRIC_AUTH_MODES } from "@shared/fabricProbeAuth";
import type { QvdRegistryEntry } from "@shared/schema";
import {
  movementConfigSchema,
  getMovementConfig,
  setMovementConfig,
  getMovementCredential,
  setMovementCredential,
  deleteMovementCredential,
  getMovementState,
  getMovementItem,
  claimMovementItem,
  completeMovementClaim,
  releaseMovementClaim,
  casPatchMovementState,
  MovementCredentialError,
  MovementStateConflictError,
  type MovementItemState,
} from "../services/fabricMovementStore";
import {
  acquireFabricApiToken,
  createCopyJobItem,
  listCopyJobItems,
  listWorkspaceItems,
  classifyFabricAccessFailure,
  runCopyJobOnDemand,
  getJobInstance,
  getCopyJobSourceBinding,
  withThrottleRetries,
  getFabricThrottleObservations,
  FABRIC_THROTTLE_ERROR_CODES,
  THROTTLE_MAX_RETRIES,
  THROTTLE_BASE_DELAY_MS,
  THROTTLE_MAX_DELAY_MS,
  THROTTLE_OBSERVATION_CAP,
  THROTTLE_MISMATCH_KEEP_CAP,
  DEFAULT_FABRIC_TIMEOUT_MS,
  type FabricAccessClassification,
} from "../services/fabricApi";
import { getCachedFabricApiToken } from "../services/fabricTokenCache";
import {
  TOKEN_TIMEOUT_MS,
  VERIFY_COUNT_TIMEOUT_MS,
  appendMovementAudit,
  landingFactsForEntries,
  assessFreshnessForMapping,
  applyRunStatusPoll,
  verifyArrivalForMapping,
  type LandingFactsReadOptions,
} from "../services/fabricMovementRuntime";
import {
  evaluateMovementPhi,
  evaluateMovementPhiForEntry,
  movementPhiFactsForState,
  invalidateMovementPhiCache,
} from "../services/movementPhiGate";
import { upsertMovementPhiAck } from "../services/fabricMovementStore";
import { loadMovementPolicy } from "../services/phiPolicyStore";
import type { MovementPhiGateInfo, MovementPhiStateFacts } from "@shared/fabricMovement";
import {
  buildMovementEvidencePack,
  renderMovementEvidenceCsv,
  renderMovementEvidencePdf,
  type MovementEvidenceAuditRef,
} from "../services/movementEvidencePack";

// Task #492 — the poll/verify runtime moved to a shared service so the
// server-side run follower executes the exact same logic. Re-exported so
// existing importers (tests) keep working.
export { TOKEN_TIMEOUT_MS, VERIFY_COUNT_TIMEOUT_MS };
export { matchLandingItem, landingFactsFrom } from "../services/fabricMovementRuntime";

/**
 * Wall-clock budget for one bulk pass. Fabric creates take a few seconds
 * each; instead of an open-ended request that a proxy or browser kills
 * opaquely, the pass stops honestly at the budget and reports what
 * remains — the client offers "Continue".
 */
export const BULK_TIME_BUDGET_MS = 25_000;

/**
 * Task #514 — no Fabric call fired inside a bulk pass may outlive the
 * pass. Each call's request timeout is capped at the time remaining
 * before the pass deadline (never raised above the normal per-request
 * timeout), so a call started late — preflight, first attempt, or a
 * throttle retry — is cut off at the deadline instead of dawdling up to
 * its full default timeout past the budget. The floor is enforced at
 * EVERY fire point: the loop-top skip, a request-boundary gate right
 * before each create/run attempt (local claim/PHI work between the two
 * may have consumed the rest of the pass), and the throttle-retry
 * deadline (pulled in by the floor so a retry never fires into less
 * than a real timeout). Items that no longer fit are never fired with a
 * ~0ms timeout — they truthfully return to "remaining" for Continue —
 * so a fired call always gets at least the floor and the response can
 * overrun the budget by at most the floor. A cut-off call surfaces as
 * the same transport failure a network loss produces — no new outcome
 * semantics.
 */
export const MIN_BULK_CALL_TIMEOUT_MS = 2_000;
const bulkCallTimeoutMs = (deadline: number): number =>
  Math.min(DEFAULT_FABRIC_TIMEOUT_MS, Math.max(MIN_BULK_CALL_TIMEOUT_MS, deadline - Date.now()));

/**
 * What a green access check honestly proves — and what it can't. The
 * client renders this verbatim so the wording has exactly one source.
 * (Fabric's List Items call needs only Viewer, so no read-only check can
 * prove the Contributor role that create needs; overclaiming here would
 * turn the M-1 runbook case into a false "all clear".)
 */
export const WORKSPACE_REACHABLE_NOTE =
  "The stored service principal listed this workspace's items — Entra sign-in, the tenant's service-principal API access, and at least the Viewer role are all confirmed. Listing cannot prove the Contributor role that creating Copy jobs needs: if Create still fails with a 403, raise the principal's workspace role from Viewer to Contributor.";

/**
 * Appended to a definitive 403 from the create call itself. By that point
 * the adopt-by-name list succeeded with the SAME token in the SAME request
 * (control flow guarantees it — the create is unreachable otherwise), so
 * the principal can read the workspace but not create in it: the
 * Viewer-role signature the runbook's M-1 case describes.
 */
export const VIEWER_CREATE_HINT =
  "The workspace item list succeeded moments earlier with this same sign-in, so the principal can READ the workspace but Fabric refused the create — that is what a Viewer-role grant looks like. Copy-job creation needs Contributor or higher: raise the principal's role under Workspace → Manage access.";

function auditActor(req: Request) {
  const user = req.user as { id?: string; username?: string } | undefined;
  return {
    userId: user?.id ?? null,
    username: user?.username ?? null,
    ipAddress: safeReqIp(req),
    userAgent: safeReqHeader(req, "user-agent"),
  };
}

// ─── Landing-facts join (logic lives in fabricMovementRuntime) ──────────

/**
 * Final PHI gate re-check, run against a FRESH registry row immediately
 * before the irreversible Fabric side effect (item create / run start).
 * The early gate at the top of each route gives fast, honest refusals;
 * this one closes the window between that evaluation and the Fabric call
 * — a concurrent registry edit, or a policy flip on another replica,
 * must win. On success it returns the fresh gate so callers freeze THESE
 * facts (the check that actually admitted the side effect) into item
 * state, not the route-top evaluation's.
 */
async function finalMovementPhiCheck(
  req: Request,
  mappingId: string,
): Promise<
  | { allowed: true; gate: MovementPhiGateInfo }
  | { allowed: false; reason: string; phi?: MovementPhiGateInfo }
> {
  const fresh = await storage.getQvdRegistryEntry(mappingId);
  if (!fresh) {
    return {
      allowed: false,
      reason:
        "This mapping was removed from the QVD source registry while the request was processing — nothing was sent to Fabric (the gate fails closed).",
    };
  }
  const gate = await evaluateMovementPhiForEntry(scopeFromRequest(req), fresh);
  if (gate.gate !== "allow") {
    return {
      allowed: false,
      reason: gate.reason ?? "The PHI check refused movement for this mapping.",
      phi: gate,
    };
  }
  return { allowed: true, gate };
}

async function landingFactsByEntryId(
  req: Request,
  entries: QvdRegistryEntry[],
  opts?: LandingFactsReadOptions,
): Promise<Map<string, MovementLandingFacts>> {
  return landingFactsForEntries(scopeFromRequest(req), entries, opts);
}

// ─── Schemas ────────────────────────────────────────────────────────────

const credentialSchema = z
  .object({
    authMode: z.enum(FABRIC_AUTH_MODES as unknown as [string, ...string[]]),
    tenantId: z.string().trim().max(200).optional(),
    clientId: z.string().trim().max(200).optional(),
    clientSecret: z.string().max(4000).optional(),
    certificatePem: z.string().max(64_000).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.authMode === "client_secret") {
      if (!val.tenantId || !val.clientId || !val.clientSecret) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "client_secret mode needs tenantId, clientId, and clientSecret",
        });
      }
    }
    if (val.authMode === "certificate") {
      if (!val.tenantId || !val.clientId || !val.certificatePem) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "certificate mode needs tenantId, clientId, and certificatePem",
        });
      }
    }
  });

const createItemSchema = z.object({ mappingId: z.string().trim().min(1).max(200) });

/** Task #492 — options for the bulk routes. `maxItems` mainly serves tests. */
const bulkOptionsSchema = z
  .object({
    maxItems: z.number().int().min(1).max(500).optional(),
    /** Task #500 — bulk-run only: restrict candidates to mappings whose
     * landing-freshness verdict is "stale". The server re-derives the
     * stale set from persisted facts; the client's count is display-only. */
    staleOnly: z.boolean().optional(),
  })
  .optional();

// ─── Routes ─────────────────────────────────────────────────────────────

export function registerFabricMovementRoutes(app: Express): void {
  /**
   * Status snapshot for the admin page: config, credential summary (no
   * secret material), and one row per registry mapping with its support
   * verdict + live-mode state. Page read — unaudited.
   */
  app.get(
    "/api/admin/fabric-movement",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const [entries, config, credential, state, phiPolicy] = await Promise.all([
        storage.listQvdRegistry(),
        getMovementConfig(),
        getMovementCredential(),
        getMovementState(),
        loadMovementPolicy(),
      ]);
      // PHI gate per mapping — the server is the single decision source;
      // the client renders `phi` verbatim and never re-derives verdicts.
      // Snapshot reads may serve a ≤30s cache (write paths always
      // re-evaluate fresh).
      const phi = await evaluateMovementPhi(scopeFromRequest(req), entries);
      // Task #500 — landing freshness per mapping, from persisted facts
      // only (nothing probed live). Computed server-side; the client
      // renders the verdicts and notes verbatim and never re-derives.
      // Task #504 — this read is served from the landing-facts memo,
      // validated against the DB version token on every call (every
      // conversion-report write bumps it in the same transaction), so
      // the page stays fast with thousands of jobs WITHOUT ever serving
      // facts older than the persisted rows they summarize.
      // A landing-facts read failure must not take down the whole admin
      // page (config/credential visibility rides this response). On
      // failure the WHOLE map is null and every row reports
      // freshness:null — "not assessed" — never an assessment against
      // missing facts (which would fabricate "no newer source copy is
      // recorded" out of an IO error). The raw error stays in the server
      // log. The stale-scoped ACTION path below deliberately does NOT
      // degrade this way: it re-reads FRESH facts and fails closed rather
      // than guess a stale set.
      const landing = await landingFactsByEntryId(req, entries).catch((err: unknown): null => {
        // eslint-disable-next-line no-console
        console.error(
          `[fabricMovement] snapshot: landing facts read failed (freshness not assessed this response): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return null;
      });
      const nowMs = Date.now();
      res.json({
        config,
        credential: credential.present ? credential.summary : null,
        docBasis: { verifiedOn: FABRIC_MOVEMENT_DOC_VERIFIED_ON, pages: FABRIC_MOVEMENT_DOC_PAGES },
        liveModeReady: Boolean(config?.enabled && credential.present),
        // Task #508 — server-stated fact for the page's summary strip:
        // when true, freshness is "not assessed" on every row of THIS
        // response and zero stale findings must not read as all-clear.
        landingFactsUnavailable: landing === null,
        phiMovementPolicy: phiPolicy,
        mappings: entries.map((e) => ({
          id: e.id,
          filenamePattern: e.filenamePattern,
          kind: e.upstreamKind,
          kindLabel: movementKindLabel(e.upstreamKind),
          support: movementSupportFor(e.upstreamKind, e.upstreamConfig),
          state: state[e.id] ?? null,
          phi: phi.get(e.id) ?? null,
          freshness: landing
            ? assessFreshnessForMapping(state[e.id], landing.get(e.id), nowMs)
            : null,
        })),
      });
    }),
  );

  /**
   * Task #513 — pilot evidence surface for REAL Microsoft throttling. The
   * throttle-recovery path (Task #507) is proven against simulated 429s
   * only; this endpoint returns the raw wire form of every throttle signal
   * the live client has actually observed (verbatim Retry-After header +
   * errorCode, per Fabric call) and compares it mechanically against what
   * the retry path parses — FABRIC_THROTTLE_ERROR_CODES and
   * parseRetryAfterMs — so a real-world mismatch is named, never buried.
   * The verdict is computed from AGGREGATE counters that cover every
   * observation since server start; the bounded lists in the response
   * (newest-N ring + pinned first mismatches) are illustrative, so an
   * early mismatch can never be evicted into a false clean verdict.
   * Read-only page read (unaudited); evidence-only, retry behavior is
   * elsewhere. In-memory since server start; each observation is also
   * logged as "[fabricApi] throttle observed" for a durable copy.
   */
  app.get(
    "/api/admin/fabric-movement/throttle-observations",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const {
        total,
        observations,
        byRetryAfterForm,
        unknownErrorCodeCount,
        distinctUnknownErrorCodes,
        mismatchObservations,
        mismatchObservationsDropped,
      } = getFabricThrottleObservations();
      // Aggregate-sourced (eviction-proof) — deliberately NOT derived from
      // the bounded ring, which may have dropped an early mismatch.
      const unparseableRetryAfterCount = byRetryAfterForm.unparseable;
      const retryAfterFormsObserved = (
        ["delta-seconds", "http-date", "absent", "unparseable"] as const
      ).filter((form) => byRetryAfterForm[form] > 0);
      const mismatch = unknownErrorCodeCount > 0 || unparseableRetryAfterCount > 0;
      const verdict =
        total === 0
          ? "No throttle signals have been observed since this server started. Evidence appears here (and in the server log as \"[fabricApi] throttle observed\") the first time Microsoft answers a Fabric call with HTTP 429 or a known throttle errorCode."
          : mismatch
            ? `MISMATCH between observed throttles and what the retry path handles: of all ${total} observation(s) since server start, ${unknownErrorCodeCount} carried an errorCode outside the known list and ${unparseableRetryAfterCount} carried an unparseable Retry-After (aggregate counts — an observation evicted from the bounded lists below still counts, and the first mismatches are pinned verbatim in mismatchObservations). Any errorCodesNotInKnownList entry is a code Microsoft actually emitted that FABRIC_THROTTLE_ERROR_CODES does not contain — on a non-429 status such a response would be misfiled as a plain failure. An unparseable Retry-After means Microsoft sent a form parseRetryAfterMs does not read, so those retries fell back to exponential backoff instead of honoring the instruction. Fix the list/parser and pin the observed real-world form with a regression test (Task #513).`
            : `All ${total} throttle signal(s) observed since this server started match what the retry path handles: every Retry-After was parseable in the form observed, and every errorCode that came back is in FABRIC_THROTTLE_ERROR_CODES. This verdict is computed from aggregate counters covering every observation — the bounded observation lists cannot hide an evicted mismatch.`;
      res.json({
        constants: {
          throttleErrorCodes: Array.from(FABRIC_THROTTLE_ERROR_CODES).sort(),
          maxRetries: THROTTLE_MAX_RETRIES,
          baseDelayMs: THROTTLE_BASE_DELAY_MS,
          maxDelayMs: THROTTLE_MAX_DELAY_MS,
        },
        total,
        observations,
        byRetryAfterForm,
        mismatchObservations,
        mismatchObservationsDropped,
        comparison: {
          retryAfterFormsObserved,
          unparseableRetryAfterCount,
          unknownErrorCodeCount,
          errorCodesNotInKnownList: distinctUnknownErrorCodes,
          verdict,
        },
        note: `In-memory since server start. Aggregate counters cover all ${total} observation(s); the ring keeps the newest ${observations.length} (cap ${THROTTLE_OBSERVATION_CAP}) and mismatchObservations pins the first ${THROTTLE_MISMATCH_KEEP_CAP} mismatch-relevant observations verbatim (values untruncated), so eviction can never fake a clean verdict. The server log line per observation is the durable copy. Provoke deliberately with scripts/pilot-throttle-burst.ts — see docs/fabric-pilot-runbook.md.`,
      });
    }),
  );

  /**
   * Floor export: the full movement-definition bundle as a downloadable
   * JSON artifact. Available regardless of live-mode configuration — this
   * is the hand-off a data engineer works from.
   */
  app.get(
    "/api/admin/fabric-movement/export",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const [entries, state] = await Promise.all([storage.listQvdRegistry(), getMovementState()]);
      const landing = await landingFactsByEntryId(req, entries);
      // Persisted arrival verdicts ride into the bundle SANITIZED — the
      // builder strips raw driver error text (probe-message export
      // boundary) and adds the honest per-verdict note.
      const verifications = new Map<string, MovementVerificationRecord>();
      for (const e of entries) {
        const v = state[e.id]?.verification;
        if (v) verifications.set(e.id, v);
      }
      const bundle = buildMovementBundle(entries, landing, new Date().toISOString(), verifications);
      const clientInfo = getClientInfo(req);
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: { op: "movement_definitions_json", mappingCount: bundle.totals.mappings },
        ...clientInfo,
      });
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="fabric_movement_definitions.json"`,
      );
      res.send(JSON.stringify(bundle, null, 2));
    }),
  );

  app.put(
    "/api/admin/fabric-movement/config",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = movementConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid config" });
      }
      const actor = auditActor(req);
      await setMovementConfig(parsed.data, actor.username);
      await appendAuditLog({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_config_updated",
          workspaceId: parsed.data.workspaceId,
          lakehouseId: parsed.data.lakehouseId,
          enabled: parsed.data.enabled,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      res.json({ ok: true, config: parsed.data });
    }),
  );

  app.put(
    "/api/admin/fabric-movement/credential",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = credentialSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? "Invalid credential" });
      }
      const actor = auditActor(req);
      let summary;
      try {
        summary = await setMovementCredential(
          {
            authMode: parsed.data.authMode as never,
            tenantId: parsed.data.tenantId,
            clientId: parsed.data.clientId,
            clientSecret: parsed.data.clientSecret,
            certificatePem: parsed.data.certificatePem,
          },
          actor.username,
        );
      } catch (err) {
        if (err instanceof MovementCredentialError) {
          return res.status(400).json({ error: err.message });
        }
        throw err;
      }
      await appendAuditLog({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        // Metadata only — never secret material.
        details: {
          op: "movement_credential_stored",
          authMode: summary.authMode,
          ...(summary.tenantId ? { tenantId: summary.tenantId } : {}),
          ...(summary.clientId ? { clientId: summary.clientId } : {}),
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      res.json({ ok: true, credential: summary });
    }),
  );

  app.delete(
    "/api/admin/fabric-movement/credential",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const actor = auditActor(req);
      await deleteMovementCredential();
      await appendAuditLog({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: { op: "movement_credential_deleted" },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      res.json({ ok: true });
    }),
  );

  /**
   * Pre-create access check (Task #484): list the workspace's items with
   * the STORED movement SP, so a wrong role / disabled tenant setting /
   * broken sign-in surfaces as a classified, actionable verdict BEFORE any
   * Copy job create is attempted — instead of a cryptic 401/403 halfway
   * through a create. Read-only and non-destructive; audited as
   * `movement_access_checked`. Deliberately does NOT require live mode to
   * be enabled: like the status snapshot, it is exactly what an admin runs
   * before flipping the switch. HTTP 200 means "the check executed" — the
   * verdict (ok/failed + classification) rides in `result`; 409 is
   * reserved for missing prerequisites.
   */
  app.post(
    "/api/admin/fabric-movement/check-access",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const config = await getMovementConfig();
      if (!config?.workspaceId) {
        return res.status(409).json({
          error: "No Fabric workspace is configured — save the workspace ID first",
        });
      }
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({
          error: credential.present
            ? "The stored movement credential cannot be decrypted — re-save it"
            : "No movement credential stored — save the Entra service principal first",
        });
      }

      const checkedAt = new Date().toISOString();
      let failure: {
        classification: FabricAccessClassification;
        guidance: string;
        detail: string;
      } | null = null;

      const token = await acquireFabricApiToken(credential.credential, TOKEN_TIMEOUT_MS);
      if ("error" in token) {
        failure = {
          ...classifyFabricAccessFailure({ source: "token", error: token.error }),
          detail: token.error,
        };
      } else {
        const listed = await listWorkspaceItems({
          token: token.token,
          workspaceId: config.workspaceId,
        });
        if (!listed.ok) {
          failure = {
            ...classifyFabricAccessFailure({
              source: "api",
              status: listed.status,
              error: listed.error,
            }),
            detail: listed.error,
          };
        }
      }

      const actor = auditActor(req);
      const auditWarning = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_access_checked",
          workspaceId: config.workspaceId,
          outcome: failure ? "failed" : "ok",
          ...(failure ? { classification: failure.classification, detail: failure.detail } : {}),
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });

      res.json({
        ok: true,
        result: failure
          ? {
              status: "failed" as const,
              workspaceId: config.workspaceId,
              checkedAt,
              classification: failure.classification,
              guidance: failure.guidance,
              detail: failure.detail,
            }
          : {
              status: "ok" as const,
              workspaceId: config.workspaceId,
              checkedAt,
              note: WORKSPACE_REACHABLE_NOTE,
            },
        ...(auditWarning ? { auditWarning } : {}),
      });
    }),
  );

  /**
   * Live mode step 1: create the Copy job item in the customer workspace.
   * Guards fail closed with the specific missing prerequisite; the Fabric
   * error (when the API rejects us) is returned verbatim.
   */
  app.post(
    "/api/admin/fabric-movement/items",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = createItemSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "mappingId is required" });

      const entry = await storage.getQvdRegistryEntry(parsed.data.mappingId);
      if (!entry) return res.status(404).json({ error: "Registry mapping not found" });

      const support = movementSupportFor(entry.upstreamKind, entry.upstreamConfig);
      if (support.status !== "supported") {
        return res.status(409).json({
          error: `Movement is ${support.status === "not_applicable" ? "not applicable" : "unsupported"} for this mapping: ${support.notes[0] ?? support.status}`,
        });
      }

      // PHI gate — evaluated FRESH at action time (never from the snapshot
      // cache). Refusals carry the full gate info so the client can show
      // the findings behind the refusal. (`let`: the final pre-side-effect
      // re-check below replaces this with the gate that actually admitted
      // the create.)
      let phiGate = await evaluateMovementPhiForEntry(scopeFromRequest(req), entry);
      if (phiGate.gate !== "allow") {
        return res.status(409).json({ error: phiGate.reason, phi: phiGate });
      }

      const config = await getMovementConfig();
      if (!config?.enabled) {
        return res.status(409).json({
          error:
            "Live movement is not configured — set the Fabric workspace and enable movement first (the definition export works without it)",
        });
      }
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({
          error: credential.present
            ? "The stored movement credential cannot be decrypted — re-save it"
            : "No movement credential stored — save the Entra service principal first",
        });
      }

      // Durable create guard: the helm deployment runs 2+ web replicas, so
      // an in-process lock cannot arbitrate a double-submitted Create.
      // Claiming the mapping's fabric_movement_items row (PK INSERT) BEFORE
      // any Fabric call makes the database the arbiter — exactly one
      // claimant on any pod proceeds; a Fabric failure releases the claim.
      const actor = auditActor(req);
      const claim = await claimMovementItem(entry.id, actor.username);
      if (!claim.claimed) {
        return res.status(409).json({
          error:
            claim.reason === "exists"
              ? `A Copy job item already exists for this mapping (${claim.itemId})`
              : "A Copy job item is already being created for this mapping — refresh in a moment",
        });
      }

      const token = await acquireFabricApiToken(credential.credential, TOKEN_TIMEOUT_MS);
      if ("error" in token) {
        await releaseMovementClaim(entry.id, claim.claimVersion);
        return res.status(502).json({ error: token.error });
      }

      const displayName = movementDisplayName(entry.filenamePattern, entry.id);

      // Recovery-first: a previous create may have succeeded without this
      // app ever hearing back (lost response, pod crashed past its claim
      // lease). Item creates have no idempotency key, but the display
      // name is deterministic per mapping — so look before creating and
      // ADOPT an existing item instead of duplicating it.
      const existing = await listCopyJobItems({
        token: token.token,
        workspaceId: config.workspaceId,
      });
      if (!existing.ok) {
        // The lookup is a read — nothing side-effecting was attempted,
        // so releasing the claim is safe.
        await releaseMovementClaim(entry.id, claim.claimVersion);
        // Same decoder ring as the explicit access check: an admin who
        // skipped the pre-flight still gets the diagnosis appended to the
        // verbatim error (verbatim survives; unknown adds nothing).
        const classified = classifyFabricAccessFailure({
          source: "api",
          status: existing.status,
          error: existing.error,
        });
        return res.status(502).json({
          error:
            classified.classification === "unknown"
              ? existing.error
              : `${existing.error} — ${classified.guidance}`,
        });
      }
      // Final gate re-check against a fresh registry row: the item lookup
      // above took real time, and the mapping (or the policy, possibly on
      // another replica) may have changed since the gate at the top of
      // this route. Nothing side-effecting has happened yet, so the claim
      // releases safely.
      const finalPhi = await finalMovementPhiCheck(req, entry.id);
      if (!finalPhi.allowed) {
        await releaseMovementClaim(entry.id, claim.claimVersion);
        return res.status(409).json({
          error: finalPhi.reason,
          ...(finalPhi.phi ? { phi: finalPhi.phi } : {}),
        });
      }
      // Frozen facts must reflect the check that admitted the side effect.
      phiGate = finalPhi.gate;

      const adoptable = existing.items.find((i) => i.displayName === displayName);

      let itemId: string;
      if (adoptable) {
        itemId = adoptable.id;
      } else {
        const created = await createCopyJobItem({
          token: token.token,
          workspaceId: config.workspaceId,
          displayName,
          description:
            "Created by VizShift data movement. Source spec + destination suggestion: see the VizShift movement export for this mapping. One-time setup: bind the source and destination in this item, using a Fabric connection that holds the credentials.",
          contentJson: MINIMAL_COPY_JOB_CONTENT,
        });
        if (!created.ok) {
          if (created.indeterminate) {
            // Fabric may have created the item even though the answer was
            // lost. Releasing the claim now would invite a duplicate
            // create — keep it; once the lease expires, a retry runs the
            // adopt-by-name lookup above and recovers the item if it
            // exists instead of creating a second one.
            return res.status(502).json({
              error: `${created.error} — the outcome is unknown: the item may exist in Fabric. This mapping stays reserved for a few minutes; retry after that and VizShift will adopt the item if it was created.`,
            });
          }
          await releaseMovementClaim(entry.id, claim.claimVersion);
          // A definitive 403 here, AFTER the adopt-by-name list succeeded
          // with the same token, is the can-read-but-not-create signature —
          // name the actual fix instead of leaving a bare Fabric 403.
          return res.status(502).json({
            error:
              created.status === 403 ? `${created.error} — ${VIEWER_CREATE_HINT}` : created.error,
          });
        }
        itemId = created.itemId;
      }

      const itemState: MovementItemState = {
        itemId,
        displayName,
        workspaceId: config.workspaceId,
        createdAt: new Date().toISOString(),
        // Honesty: we uploaded a definition with no source, but we have
        // NOT read it back — the tri-state is defined as the result of
        // a getDefinition verification, so until one succeeds this is
        // "unknown", never an asserted "unbound".
        sourceBinding: "unknown",
        ...(adoptable ? { adopted: true } : {}),
        // Freeze what the PHI gate knew when it let this create through.
        phi: movementPhiFactsForState(phiGate),
      };
      try {
        await completeMovementClaim(entry.id, claim.claimVersion, itemState, actor.username);
      } catch (err) {
        if (err instanceof MovementStateConflictError) {
          // Pathological path: this create stalled past the claim lease and
          // another replica took the mapping over. The item WAS created (or
          // adopted) — say so honestly instead of pretending nothing
          // happened.
          return res.status(502).json({
            error: `The Copy job item was ${adoptable ? "adopted" : "created"} (${itemId}) but could not be recorded — another create took over this mapping while this one was stalled. Check the Fabric workspace for duplicate items before retrying.`,
          });
        }
        throw err;
      }
      const auditWarning = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_item_created",
          mappingId: entry.id,
          filenamePattern: entry.filenamePattern,
          itemId,
          workspaceId: config.workspaceId,
          displayName,
          ...(adoptable ? { adopted: true } : {}),
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      res.status(201).json({
        ok: true,
        state: itemState,
        note: adoptable
          ? "An item named for this mapping already existed in the workspace — VizShift adopted it instead of creating a duplicate (a previous create's outcome was likely lost). If its source/destination are already bound in Fabric, it is ready to run."
          : "Item created with the minimal documented definition. One-time step: open it in Fabric and bind the source (and destination), then run from here.",
        ...(auditWarning ? { auditWarning } : {}),
      });
    }),
  );

  /**
   * Task #492 — bulk create: one action that creates the Copy job item
   * for EVERY supported mapping that doesn't have one yet. Same
   * per-mapping semantics as the single create (durable claim, adopt-by-
   * name recovery, honest indeterminate handling) — the bulk route is a
   * loop, not a new code path. Per-item outcomes are itemized; the pass
   * stops at a wall-clock budget and reports what remains instead of
   * dying opaquely in a proxy timeout.
   */
  app.post(
    "/api/admin/fabric-movement/items/bulk-create",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsedOpts = bulkOptionsSchema.safeParse(req.body ?? {});
      if (!parsedOpts.success) {
        return res.status(400).json({ error: "maxItems must be an integer between 1 and 500" });
      }
      const maxItems = parsedOpts.data?.maxItems ?? Number.MAX_SAFE_INTEGER;

      const config = await getMovementConfig();
      if (!config?.enabled) {
        return res.status(409).json({
          error:
            "Live movement is not configured — set the Fabric workspace and enable movement first (the definition export works without it)",
        });
      }
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({
          error: credential.present
            ? "The stored movement credential cannot be decrypted — re-save it"
            : "No movement credential stored — save the Entra service principal first",
        });
      }

      const [entries, state] = await Promise.all([storage.listQvdRegistry(), getMovementState()]);
      // Candidates: supported mappings with no recorded item. A mapping
      // mid-create (claim placeholder, state still null) slips through
      // here and is refused per-item by the claim — itemized, not hidden.
      const candidates = entries
        .filter(
          (e) =>
            movementSupportFor(e.upstreamKind, e.upstreamConfig).status === "supported" &&
            !state[e.id],
        )
        .sort((a, b) =>
          a.filenamePattern === b.filenamePattern
            ? a.id.localeCompare(b.id)
            : a.filenamePattern.localeCompare(b.filenamePattern),
        );

      const results: Array<{
        mappingId: string;
        filenamePattern: string;
        outcome: "created" | "adopted" | "refused" | "failed" | "throttled";
        reason?: string;
        itemId?: string;
      }> = [];
      const totals = { candidates: candidates.length, processed: 0, created: 0, adopted: 0, refused: 0, failed: 0, throttled: 0, remaining: 0 };
      if (candidates.length === 0) {
        return res.json({ ok: true, results, totals });
      }

      // Task #514 — the pass budget starts BEFORE the Microsoft preflight
      // (token + workspace listing) and the PHI batch below: a slow
      // preflight spends the same ~25s the loop does, so the route's
      // answer stays inside the budget no matter which call Microsoft is
      // slow on. Preflight requests carry a remaining-time cap too.
      const deadline = Date.now() + BULK_TIME_BUDGET_MS;

      // One token + ONE workspace listing up front: every item's adopt-by-
      // name lookup reads from this snapshot instead of re-listing per
      // item. If either fails, NOTHING was attempted — whole-action error.
      const token = await acquireFabricApiToken(
        credential.credential,
        Math.min(TOKEN_TIMEOUT_MS, bulkCallTimeoutMs(deadline)),
      );
      if ("error" in token) return res.status(502).json({ error: token.error });
      // Task #514 — the token itself may have consumed the pass (slow but
      // successful). Once less than the per-call floor remains, NOTHING
      // more is fired at Fabric: the pass ends with the same whole-action
      // preflight error a failed listing produces — nothing was attempted,
      // nothing was claimed, and running the pass again continues.
      if (deadline - Date.now() < MIN_BULK_CALL_TIMEOUT_MS) {
        return res.status(502).json({
          error:
            "The pass's time budget was exhausted during preflight (acquiring the Fabric sign-in took too long) — no listing was requested and nothing was attempted. Run the pass again to continue.",
        });
      }
      const existing = await listCopyJobItems({
        token: token.token,
        workspaceId: config.workspaceId,
        // The whole listing (every page) must fit what is left of the pass
        // (guaranteed positive by the gate above).
        budgetMs: deadline - Date.now(),
      });
      if (!existing.ok) {
        const classified = classifyFabricAccessFailure({
          source: "api",
          status: existing.status,
          error: existing.error,
        });
        return res.status(502).json({
          error:
            classified.classification === "unknown"
              ? existing.error
              : `${existing.error} — ${classified.guidance}`,
        });
      }
      const byName = new Map(existing.items.map((i) => [i.displayName, i]));

      // PHI gate for every candidate, evaluated fresh in ONE pass (one
      // landing-facts join + one producer-script lookup, not per item).
      // Gated mappings stay IN the candidate count and are refused
      // per-item — visibly, not silently skipped — so the client's
      // candidate math still agrees with the server's.
      const phiGates = await evaluateMovementPhi(scopeFromRequest(req), candidates, {
        fresh: true,
      });

      const actor = auditActor(req);
      let auditFailures = 0;

      for (const entry of candidates) {
        // Task #514 — an item is only attempted while a real call still
        // fits the budget; near-deadline items are skipped into
        // "remaining" (for Continue) instead of fired with a ~0ms timeout.
        if (totals.processed >= maxItems || deadline - Date.now() < MIN_BULK_CALL_TIMEOUT_MS) break;
        totals.processed += 1;
        const row = (
          outcome: "created" | "adopted" | "refused" | "failed" | "throttled",
          extra: { reason?: string; itemId?: string } = {},
        ) => {
          totals[outcome] += 1;
          results.push({ mappingId: entry.id, filenamePattern: entry.filenamePattern, outcome, ...extra });
        };

        let phiGate = phiGates.get(entry.id);
        if (!phiGate || phiGate.gate !== "allow") {
          row("refused", {
            reason:
              phiGate?.reason ??
              "The PHI check could not complete, so movement is refused (the gate fails closed)",
          });
          continue;
        }

        const claim = await claimMovementItem(entry.id, actor.username);
        if (!claim.claimed) {
          row("refused", {
            reason:
              claim.reason === "exists"
                ? `A Copy job item already exists for this mapping (${claim.itemId})`
                : "A Copy job item is already being created for this mapping — refresh in a moment",
            ...(claim.reason === "exists" && claim.itemId ? { itemId: claim.itemId } : {}),
          });
          continue;
        }

        // Final per-item re-check: candidates were gated in one batch up
        // front, and earlier items' Fabric calls take real time — a
        // registry edit or policy flip mid-loop must refuse THIS item.
        const finalPhi = await finalMovementPhiCheck(req, entry.id);
        if (!finalPhi.allowed) {
          await releaseMovementClaim(entry.id, claim.claimVersion);
          row("refused", { reason: finalPhi.reason });
          continue;
        }
        phiGate = finalPhi.gate;

        const displayName = movementDisplayName(entry.filenamePattern, entry.id);
        const adoptable = byName.get(displayName);
        let itemId: string;
        if (adoptable) {
          itemId = adoptable.id;
        } else {
          // Task #514 — request-boundary gate: the loop-top check ran
          // before this item's claim + final PHI re-check, and that local
          // work may have consumed what was left of the pass. A create
          // that no longer fits is never fired with a floored timeout
          // past the deadline — the claim is released, the item is
          // un-counted back into "remaining", and the pass ends, exactly
          // as if the loop-top skip had caught it.
          if (deadline - Date.now() < MIN_BULK_CALL_TIMEOUT_MS) {
            await releaseMovementClaim(entry.id, claim.claimVersion);
            totals.processed -= 1;
            break;
          }
          // Task #507 — a throttled create (429) was rejected before any
          // work happened, so retrying within the pass budget is safe and
          // never duplicates. Retry-After is honored when Microsoft sent it.
          const { result: created, throttleExhausted } = await withThrottleRetries(
            () =>
              createCopyJobItem({
                token: token.token,
                workspaceId: config.workspaceId,
                displayName,
                description:
                  "Created by VizShift data movement. Source spec + destination suggestion: see the VizShift movement export for this mapping. One-time setup: bind the source and destination in this item, using a Fabric connection that holds the credentials.",
                contentJson: MINIMAL_COPY_JOB_CONTENT,
                // Task #514 — recomputed per attempt (throttle retries
                // re-enter this closure late in the pass): the request
                // itself may not outlive the pass deadline.
                timeoutMs: bulkCallTimeoutMs(deadline),
                // The pass deadline also bounds the accepted-create LRO:
                // one slow operation must not hold the whole pass past
                // its budget (it ends as an honest indeterminate row).
                deadlineAt: deadline,
              }),
            (r) => (r.ok ? undefined : r.throttled),
            // Task #514 — the retry deadline is pulled in by the per-call
            // floor so a retry only ever fires while a real request still
            // fits the pass (never with a floored timeout past it).
            { deadline: deadline - MIN_BULK_CALL_TIMEOUT_MS },
          );
          if (!created.ok && throttleExhausted) {
            // Not a failure: nothing was created (throttle markers only
            // ride definitive rejections), so the claim releases safely
            // and the mapping stays eligible. Stop the pass here —
            // hammering the remaining items while Microsoft is telling
            // us to slow down would only earn more 429s; the untouched
            // items are reported as remaining for Continue.
            await releaseMovementClaim(entry.id, claim.claimVersion);
            row("throttled", { reason: MOVEMENT_THROTTLED_RESULT_SENTENCE });
            break;
          }
          if (!created.ok) {
            if (created.indeterminate) {
              // Same rule as the single create: the item may exist in
              // Fabric — keep the claim so a post-lease retry adopts
              // instead of duplicating.
              row("failed", {
                reason: `${created.error} — the outcome is unknown: the item may exist in Fabric. This mapping stays reserved for a few minutes; retry after that and VizShift will adopt the item if it was created.`,
              });
              continue;
            }
            await releaseMovementClaim(entry.id, claim.claimVersion);
            row("failed", {
              reason:
                created.status === 403 ? `${created.error} — ${VIEWER_CREATE_HINT}` : created.error,
            });
            continue;
          }
          itemId = created.itemId;
        }

        const itemState: MovementItemState = {
          itemId,
          displayName,
          workspaceId: config.workspaceId,
          createdAt: new Date().toISOString(),
          sourceBinding: "unknown",
          ...(adoptable ? { adopted: true } : {}),
          phi: movementPhiFactsForState(phiGate),
        };
        try {
          await completeMovementClaim(entry.id, claim.claimVersion, itemState, actor.username);
        } catch (err) {
          if (err instanceof MovementStateConflictError) {
            row("failed", {
              reason: `The Copy job item was ${adoptable ? "adopted" : "created"} (${itemId}) but could not be recorded — another create took over this mapping while this one was stalled. Check the Fabric workspace for duplicate items before retrying.`,
              itemId,
            });
            continue;
          }
          throw err;
        }
        const warn = await appendMovementAudit({
          jobId: null,
          userId: actor.userId,
          username: actor.username,
          action: "qvd_registry_changed",
          details: {
            op: "movement_item_created",
            mappingId: entry.id,
            filenamePattern: entry.filenamePattern,
            itemId,
            workspaceId: config.workspaceId,
            displayName,
            bulk: true,
            ...(adoptable ? { adopted: true } : {}),
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        });
        if (warn) auditFailures += 1;
        row(adoptable ? "adopted" : "created", {
          itemId,
          ...(adoptable
            ? { reason: "An item named for this mapping already existed in the workspace — adopted instead of duplicating" }
            : {}),
        });
      }
      totals.remaining = totals.candidates - totals.processed;

      // Summary audit: counts only (per-item rows carry the specifics).
      const summaryWarn = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_bulk_create_completed",
          throttled: totals.throttled,
          workspaceId: config.workspaceId,
          candidates: totals.candidates,
          processed: totals.processed,
          created: totals.created,
          adopted: totals.adopted,
          refused: totals.refused,
          failed: totals.failed,
          remaining: totals.remaining,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      if (summaryWarn) auditFailures += 1;

      res.json({
        ok: true,
        results,
        totals,
        ...(auditFailures > 0
          ? {
              auditWarning: `${auditFailures} audit-log append${auditFailures === 1 ? "" : "s"} failed — the actions succeeded and their state is recorded, but those events are missing from the audit trail.`,
            }
          : {}),
      });
    }),
  );

  /**
   * Stamp a Fabric-accepted run as the tracked lastRun WITHOUT clobbering
   * a DIFFERENT run that is still in flight. Between an idle snapshot and
   * this write, another actor (second admin, a bulk pass, another
   * replica) may have started and recorded their own run; overwriting it
   * would orphan the durable follow target the server-side follower
   * relies on. The accepted run remains a Fabric-side fact (audited)
   * either way. `ok && !written` = refused to clobber an in-flight run.
   */
  const stampRunStarted = (
    mappingId: string,
    jobInstanceId: string,
    startedAt: string,
    username: string | null,
    phi?: MovementPhiStateFacts,
  ) =>
    casPatchMovementState(
      mappingId,
      (cur) => {
        if (
          cur.lastRun &&
          cur.lastRun.jobInstanceId !== jobInstanceId &&
          (cur.lastRun.status === "NotStarted" || cur.lastRun.status === "InProgress")
        ) {
          return null;
        }
        return {
          lastRun: {
            jobInstanceId,
            status: "NotStarted" as const,
            startedAt,
          },
          // Refresh the frozen PHI facts to what the gate knew when it
          // let THIS run through (create-time facts may be stale).
          ...(phi ? { phi } : {}),
        };
      },
      username,
    );

  /** Row reason / stateWarning for a run stamp that did not persist. */
  const runStampWarning = (cas: { ok: boolean; written?: boolean }): string =>
    cas.ok
      ? "Fabric accepted this run, but a different in-flight run was recorded for this mapping in the meantime — that one keeps being followed; this run is audited only. Refresh status to reconcile."
      : "Fabric accepted the run, but recording it locally lost a concurrent-update race — refresh status to reconcile.";

  /**
   * Task #492 — bulk run: one action that starts the Copy job for every
   * created mapping that is idle. Per-item refusals are honest and
   * itemized: a provably-unbound definition would "run" and move nothing,
   * so it is refused, and an already-active run is left to finish (its
   * outcome is recorded by the follower/poll, and Fabric would dedupe a
   * concurrent start anyway). Unknown/changed bindings proceed — running
   * is the honest probe when we cannot prove the binding either way.
   */
  app.post(
    "/api/admin/fabric-movement/items/bulk-run",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsedOpts = bulkOptionsSchema.safeParse(req.body ?? {});
      if (!parsedOpts.success) {
        return res.status(400).json({ error: "maxItems must be an integer between 1 and 500" });
      }
      const maxItems = parsedOpts.data?.maxItems ?? Number.MAX_SAFE_INTEGER;
      const staleOnly = parsedOpts.data?.staleOnly === true;

      const config = await getMovementConfig();
      if (!config?.enabled) {
        return res.status(409).json({ error: "Live movement is not configured or is disabled" });
      }
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({ error: "No usable movement credential stored" });
      }

      // Candidates: state rows with a created item JOINED to their CURRENT
      // registry entry, which must still classify as supported. A mapping
      // edited to an unsupported source (or deleted) after its item was
      // created is not an eligible mapping — the client already excludes
      // it from the candidate count, and the server must agree; item
      // state alone is stale evidence of runnability.
      const [entries, state] = await Promise.all([storage.listQvdRegistry(), getMovementState()]);
      const entryById = new Map(entries.map((e) => [e.id, e] as const));
      const allRows = Object.entries(state)
        .filter(([mappingId, s]) => {
          if (!s.itemId) return false;
          const entry = entryById.get(mappingId);
          if (!entry) return false;
          return movementSupportFor(entry.upstreamKind, entry.upstreamConfig).status === "supported";
        })
        .sort(([, a], [, b]) =>
          a.displayName === b.displayName ? 0 : a.displayName < b.displayName ? -1 : 1,
        );

      // Task #500 — stale scope: the server re-derives the stale set from
      // the same persisted facts the status snapshot reports, so a stale
      // page can't widen the scope. Freshness narrows CANDIDACY only —
      // every started run still passes the identical per-item PHI gate,
      // final re-check, and audit path below, unchanged.
      let rows = allRows;
      if (staleOnly) {
        const staleEntries = allRows
          .map(([mappingId]) => entryById.get(mappingId))
          .filter((e): e is QvdRegistryEntry => e !== undefined);
        // ACTION path (Task #504): the stale set is re-derived from a
        // fresh facts read at action time — never from the snapshot memo,
        // so a cached stale set can never widen or steer what runs.
        const landing = await landingFactsByEntryId(req, staleEntries, { fresh: true });
        const nowMs = Date.now();
        rows = allRows.filter(
          ([mappingId, s]) =>
            assessFreshnessForMapping(s, landing.get(mappingId), nowMs)?.verdict === "stale",
        );
      }

      const results: Array<{
        mappingId: string;
        filenamePattern: string;
        outcome: "started" | "refused" | "failed" | "throttled";
        reason?: string;
        jobInstanceId?: string;
      }> = [];
      const totals = { candidates: rows.length, processed: 0, started: 0, refused: 0, failed: 0, throttled: 0, remaining: 0 };
      if (rows.length === 0) {
        return res.json({ ok: true, results, totals });
      }

      // Task #514 — the pass budget starts BEFORE the preflight (PHI
      // batch + token acquisition): slow preflight work spends the same
      // ~25s the loop does, so the route's answer stays inside the
      // budget. The token request carries a remaining-time cap too.
      const deadline = Date.now() + BULK_TIME_BUDGET_MS;

      // Filename patterns for readable result rows (state rows don't carry them).
      const patternById = new Map(entries.map((e) => [e.id, e.filenamePattern] as const));

      // PHI gate for every candidate's CURRENT registry entry, fresh, in
      // one pass. Same visibility rule as bulk-create: gated mappings stay
      // in the candidate count and are refused per-item.
      const gateEntries = rows
        .map(([mappingId]) => entryById.get(mappingId))
        .filter((e): e is QvdRegistryEntry => e !== undefined);
      const phiGates = await evaluateMovementPhi(scopeFromRequest(req), gateEntries, {
        fresh: true,
      });

      const token = await acquireFabricApiToken(
        credential.credential,
        Math.min(TOKEN_TIMEOUT_MS, bulkCallTimeoutMs(deadline)),
      );
      if ("error" in token) return res.status(502).json({ error: token.error });

      const actor = auditActor(req);
      let auditFailures = 0;

      for (const [mappingId, itemState] of rows) {
        // Task #514 — same skip rule as bulk-create: only attempt an item
        // while a real call still fits; the rest stay "remaining".
        if (totals.processed >= maxItems || deadline - Date.now() < MIN_BULK_CALL_TIMEOUT_MS) break;
        totals.processed += 1;
        const pattern = patternById.get(mappingId) ?? itemState.displayName;
        const row = (
          outcome: "started" | "refused" | "failed" | "throttled",
          extra: { reason?: string; jobInstanceId?: string } = {},
        ) => {
          totals[outcome] += 1;
          results.push({ mappingId, filenamePattern: pattern, outcome, ...extra });
        };

        let phiGate = phiGates.get(mappingId);
        if (!phiGate || phiGate.gate !== "allow") {
          row("refused", {
            reason:
              phiGate?.reason ??
              "The PHI check could not complete, so movement is refused (the gate fails closed)",
          });
          continue;
        }

        const lastRun = itemState.lastRun;
        if (lastRun && (lastRun.status === "NotStarted" || lastRun.status === "InProgress")) {
          row("refused", {
            reason: `A run is already in progress (${lastRun.status}) — its outcome will be recorded when Microsoft reports it`,
          });
          continue;
        }
        if (itemState.sourceBinding === "unbound") {
          row("refused", {
            reason:
              "The Copy job definition is provably still the minimal one VizShift uploaded — no source is bound, so a run would move nothing. Bind the source in the Fabric UI first.",
          });
          continue;
        }

        // Final per-item re-check — same reason as bulk create: earlier
        // items' Fabric calls take real time, and a mid-loop registry
        // edit or policy flip must refuse THIS item.
        const finalPhi = await finalMovementPhiCheck(req, mappingId);
        if (!finalPhi.allowed) {
          row("refused", { reason: finalPhi.reason });
          continue;
        }
        phiGate = finalPhi.gate;

        // Task #514 — request-boundary gate (same rule as bulk-create):
        // the local re-checks above may have consumed what was left of
        // the pass. Nothing has been sent for this item, so it is
        // un-counted back into "remaining" instead of firing a run with
        // a floored timeout past the deadline.
        if (deadline - Date.now() < MIN_BULK_CALL_TIMEOUT_MS) {
          totals.processed -= 1;
          break;
        }

        // Task #507 — a throttled run request (429) started nothing, so
        // retrying within the pass budget is safe. Retry-After is honored
        // when Microsoft sent it; backoff is bounded otherwise.
        const { result: run, throttleExhausted } = await withThrottleRetries(
          () =>
            runCopyJobOnDemand({
              token: token.token,
              workspaceId: itemState.workspaceId,
              itemId: itemState.itemId,
              // Task #514 — recomputed per attempt: a run request fired
              // late in the pass is cut off at the pass deadline instead
              // of running its full default timeout past the budget.
              timeoutMs: bulkCallTimeoutMs(deadline),
            }),
          (r) => (r.ok ? undefined : r.throttled),
          // Task #514 — the retry deadline is pulled in by the per-call
          // floor so a retry only ever fires while a real request still
          // fits the pass (never with a floored timeout past it).
          { deadline: deadline - MIN_BULK_CALL_TIMEOUT_MS },
        );
        if (!run.ok) {
          if (throttleExhausted) {
            // Distinct from "failed": the item did nothing wrong and no
            // run exists. Stop the pass — continuing to hammer while
            // Microsoft is throttling would earn more 429s; untouched
            // items stay "remaining" and this one stays eligible too.
            row("throttled", { reason: MOVEMENT_THROTTLED_RESULT_SENTENCE });
            break;
          }
          row("failed", { reason: run.error });
          continue;
        }
        const startedAt = new Date().toISOString();
        const cas = await stampRunStarted(
          mappingId,
          run.jobInstanceId,
          startedAt,
          actor.username,
          movementPhiFactsForState(phiGate),
        );
        const warn = await appendMovementAudit({
          jobId: null,
          userId: actor.userId,
          username: actor.username,
          action: "qvd_registry_changed",
          details: {
            op: "movement_run_started",
            mappingId,
            itemId: itemState.itemId,
            jobInstanceId: run.jobInstanceId,
            bulk: true,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        });
        if (warn) auditFailures += 1;
        row("started", {
          jobInstanceId: run.jobInstanceId,
          ...(cas.ok && cas.written ? {} : { reason: runStampWarning(cas) }),
        });
      }
      totals.remaining = totals.candidates - totals.processed;

      const summaryWarn = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_bulk_run_completed",
          ...(staleOnly ? { staleOnly: true } : {}),
          candidates: totals.candidates,
          processed: totals.processed,
          started: totals.started,
          refused: totals.refused,
          failed: totals.failed,
          throttled: totals.throttled,
          remaining: totals.remaining,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      if (summaryWarn) auditFailures += 1;

      res.json({
        ok: true,
        results,
        totals,
        ...(auditFailures > 0
          ? {
              auditWarning: `${auditFailures} audit-log append${auditFailures === 1 ? "" : "s"} failed — the actions succeeded and their state is recorded, but those events are missing from the audit trail.`,
            }
          : {}),
      });
    }),
  );

  /**
   * Live mode step 2: run on demand. Success is ONLY a tracked run — a
   * 202 without a job-instance URL is treated as failure to track, not
   * success.
   */
  app.post(
    "/api/admin/fabric-movement/items/:mappingId/run",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const mappingId = String(req.params.mappingId ?? "");
      const item = await getMovementItem(mappingId);
      if (!item || !item.state?.itemId) {
        return res.status(409).json({
          error: item?.pendingClaim
            ? "The Copy job item for this mapping is still being created — refresh in a moment"
            : "No Copy job item exists for this mapping — create it first",
        });
      }
      const itemState = item.state;
      const config = await getMovementConfig();
      if (!config?.enabled) {
        return res.status(409).json({ error: "Live movement is not configured or is disabled" });
      }
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({ error: "No usable movement credential stored" });
      }

      // PHI gate — classified against the mapping's CURRENT registry
      // entry, fresh. An item whose registry mapping was deleted has
      // nothing left to classify (and matches the bulk-run candidate
      // rule that item state alone is stale evidence), so it refuses.
      const entry = await storage.getQvdRegistryEntry(mappingId);
      if (!entry) {
        return res.status(409).json({
          error:
            "This mapping no longer exists in the QVD source registry, so its PHI posture cannot be checked — the run is refused (the gate fails closed).",
        });
      }
      let phiGate = await evaluateMovementPhiForEntry(scopeFromRequest(req), entry);
      if (phiGate.gate !== "allow") {
        return res.status(409).json({ error: phiGate.reason, phi: phiGate });
      }

      const token = await acquireFabricApiToken(credential.credential, TOKEN_TIMEOUT_MS);
      if ("error" in token) return res.status(502).json({ error: token.error });

      // Final gate re-check right before the run call — token acquisition
      // took real time, and the mapping or policy may have changed since
      // the gate above.
      const finalPhi = await finalMovementPhiCheck(req, mappingId);
      if (!finalPhi.allowed) {
        return res.status(409).json({
          error: finalPhi.reason,
          ...(finalPhi.phi ? { phi: finalPhi.phi } : {}),
        });
      }
      // Frozen facts must reflect the check that admitted the side effect.
      phiGate = finalPhi.gate;

      const run = await runCopyJobOnDemand({
        token: token.token,
        workspaceId: itemState.workspaceId,
        itemId: itemState.itemId,
      });
      if (!run.ok) return res.status(502).json({ error: run.error });

      const actor = auditActor(req);
      const startedAt = new Date().toISOString();
      // Versioned (CAS) stamp: a concurrent poll merges against fresh
      // state instead of clobbering this write (or vice versa), and a
      // DIFFERENT in-flight run recorded meanwhile is never overwritten
      // (stampRunStarted). Duplicate Run clicks are safe Fabric-side
      // regardless — Fabric dedupes concurrent runs of one item (the
      // poll then reports "Deduped").
      const cas = await stampRunStarted(
        mappingId,
        run.jobInstanceId,
        startedAt,
        actor.username,
        movementPhiFactsForState(phiGate),
      );
      // The run itself is a Fabric-side fact (accepted, instance id in
      // hand) — audit it even if recording the state lost a race.
      const auditWarning = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_run_started",
          mappingId,
          itemId: itemState.itemId,
          jobInstanceId: run.jobInstanceId,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      res.status(202).json({
        ok: true,
        jobInstanceId: run.jobInstanceId,
        status: "NotStarted",
        note: "Run accepted by Fabric. Refresh status to follow it — nothing counts as moved until this run reports Completed.",
        ...(cas.ok && cas.written ? {} : { stateWarning: runStampWarning(cas) }),
        ...(auditWarning ? { auditWarning } : {}),
      });
    }),
  );

  /**
   * Live mode step 3: poll. Refreshes (a) the job-instance status when a
   * run exists and (b) the source-binding check via getDefinition. A
   * status TRANSITION is audited at most once (a no-change poll never
   * is). The run evidence itself — instance id + the status Microsoft
   * reported — lives durably in the state row; the audit row is the
   * tamper-evident record of the transition when the append succeeds
   * (audit writes are best-effort platform-wide, and a failed append is
   * disclosed in the response).
   */
  app.post(
    "/api/admin/fabric-movement/items/:mappingId/status",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const mappingId = String(req.params.mappingId ?? "");
      const item = await getMovementItem(mappingId);
      if (!item || !item.state?.itemId) {
        return res.status(409).json({
          error: item?.pendingClaim
            ? "The Copy job item for this mapping is still being created — refresh in a moment"
            : "No Copy job item exists for this mapping — create it first",
        });
      }
      const itemState = item.state;
      const credential = await getMovementCredential();
      if (!credential.present || !credential.credential) {
        return res.status(409).json({ error: "No usable movement credential stored" });
      }
      // Task #492 — polling paths reuse a cached token (keyed to the
      // credential material, refused near expiry); a re-saved credential
      // misses the cache by construction.
      const token = await getCachedFabricApiToken(credential.credential, TOKEN_TIMEOUT_MS);
      if ("error" in token) return res.status(502).json({ error: token.error });

      const actor = auditActor(req);
      const now = new Date().toISOString();

      // Task #492 — {statusOnly:true} skips the getDefinition read. The
      // client's 20-second auto-follow sends it (the binding cannot
      // change mid-run in a way that poll cadence must witness); manual
      // Refresh stays a full read.
      const statusOnly =
        (req.body as { statusOnly?: unknown } | undefined)?.statusOnly === true;

      // Source-binding check is best-effort: only a successful read
      // updates the stored verdict; a failed read is surfaced but never
      // downgrades what we previously verified.
      let bindingCheckError: string | undefined;
      let bindingPatch: Partial<MovementItemState> | undefined;
      if (!statusOnly) {
        const binding = await getCopyJobSourceBinding({
          token: token.token,
          workspaceId: itemState.workspaceId,
          itemId: itemState.itemId,
        });
        if (binding.ok) {
          bindingPatch = {
            sourceBinding: binding.binding,
            bindingBasis: binding.basis,
            bindingCheckedAt: now,
          };
        } else {
          bindingCheckError = binding.error;
        }
      }

      // Poll the run this request read from state. The CAS compute inside
      // applyRunStatusPoll re-checks the instance id against FRESH state,
      // so a new run that races in is never stamped with this poll's
      // result.
      const polledInstanceId = itemState.lastRun?.jobInstanceId ?? null;
      let poll: Awaited<ReturnType<typeof getJobInstance>> | null = null;
      if (itemState.lastRun) {
        poll = await getJobInstance({
          token: token.token,
          workspaceId: itemState.workspaceId,
          itemId: itemState.itemId,
          jobInstanceId: itemState.lastRun.jobInstanceId,
        });
        if (!poll.ok) {
          // The run poll is the primary purpose — its failure is the
          // response, with Microsoft's error intact.
          return res.status(502).json({ error: poll.error });
        }
      }

      const outcome = await applyRunStatusPoll({
        mappingId,
        itemId: itemState.itemId,
        polledInstanceId,
        instance: poll?.ok ? poll.instance : null,
        nowIso: now,
        actor,
        ...(bindingPatch ? { extraPatch: bindingPatch } : {}),
      });
      if (!outcome.cas.ok) {
        return res.status(409).json({
          error:
            outcome.cas.reason === "not_found"
              ? "The Copy job item record disappeared while refreshing — reload the page"
              : "The movement state changed while refreshing — try again",
        });
      }
      res.json({
        ok: true,
        state: outcome.cas.state,
        ...(bindingCheckError ? { bindingCheckError } : {}),
        ...(outcome.auditWarning ? { auditWarning: outcome.auditWarning } : {}),
      });
    }),
  );

  /**
   * Arrival verification (Task #491): after a run reports Completed,
   * count rows in the landing spec's SUGGESTED destination table over the
   * lakehouse SQL analytics endpoint and compare against the converted
   * QVD copy's header count.
   *
   * Verdict vocabulary (persisted with the item state, keyed to the exact
   * job instance): verified / mismatch / unverifiable + reason code.
   * Mapping-level missing facts (no lakehouse configured, no suggested
   * table, no expected count) persist as honest `unverifiable` verdicts —
   * they are answers, not errors. Transport-level refusals (endpoint
   * unresolvable, sign-in refused, table missing, query failed) also
   * persist, with the raw driver text kept admin-side only.
   *
   * CAS rule: the verdict is stamped ONLY while the verified run is still
   * this item's lastRun — if a newer run raced in, the verdict is
   * returned but NOT recorded (stateWarning says so). Audit lands exactly
   * once, only when this request's CAS write persisted the verdict.
   */
  app.post(
    "/api/admin/fabric-movement/items/:mappingId/verify",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const mappingId = String(req.params.mappingId ?? "");
      // Full ladder + CAS + audit live in fabricMovementRuntime (shared
      // with the server-side run follower, Task #492).
      const outcome = await verifyArrivalForMapping({
        mappingId,
        actor: auditActor(req),
        scope: scopeFromRequest(req),
      });
      if (outcome.kind === "blocked") {
        return res.status(outcome.status).json({ error: outcome.error });
      }
      res.json({
        ok: true,
        verification: outcome.record,
        ...(outcome.cas.ok ? { state: outcome.cas.state } : {}),
        ...(outcome.stateWarning ? { stateWarning: outcome.stateWarning } : {}),
        ...(outcome.auditWarning ? { auditWarning: outcome.auditWarning } : {}),
      });
    }),
  );

  /**
   * Task #493 — acknowledge a mapping's PHI findings. The acknowledgment
   * binds to the SIGNATURE of the findings the caller reviewed:
   *  - warn_and_acknowledge mode only — in block mode an acknowledgment
   *    cannot override the block (409, and nothing is stored).
   *  - the posted signature must equal the CURRENT classification's
   *    signature; a stale one gets a 409 telling the caller to re-review.
   *  - clear or errored classifications have nothing to acknowledge (409).
   *  - the policy's ackMinRole decides WHO may acknowledge (route floor
   *    is analyst; the handler enforces admin when the policy says so).
   */
  app.post(
    "/api/admin/fabric-movement/phi/:mappingId/acknowledge",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const mappingId = String(req.params.mappingId ?? "");
      const parsed = z
        .object({
          signature: z.string().min(16).max(128),
          note: z.string().max(500).optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "signature (16-128 chars) is required; note may not exceed 500 characters",
        });
      }

      const entry = await storage.getQvdRegistryEntry(mappingId);
      if (!entry) {
        return res.status(404).json({ error: "No such mapping in the QVD source registry" });
      }

      // FRESH policy read — this is an authorization decision (WHO may
      // acknowledge, and whether acknowledgment is allowed at all), and
      // cache invalidation is process-local: a tightening saved on
      // another replica must be honored here immediately, not after the
      // 60s TTL. The gate evaluation below reads fresh for the same
      // reason; both checks must see the same policy era.
      const policy = await loadMovementPolicy({ fresh: true });
      const user = getEffectiveUser(req);
      if (policy.ackMinRole === "admin" && user?.role !== "admin") {
        return res.status(403).json({
          error:
            "The movement policy requires an administrator's acknowledgment — ask an admin to review these findings.",
        });
      }

      const gate = await evaluateMovementPhiForEntry(scopeFromRequest(req), entry);
      if (policy.mode === "block") {
        return res.status(409).json({
          error:
            "The movement policy blocks flagged mappings outright — acknowledgments do not override a block. An administrator can change the policy on the AI & PHI Governance page.",
          phi: gate,
        });
      }
      if (gate.classification.status === "clear") {
        return res.status(409).json({
          error: "The PHI check found nothing on this mapping — there is nothing to acknowledge.",
          phi: gate,
        });
      }
      if (gate.classification.status === "error") {
        return res.status(409).json({
          error:
            "The PHI check could not complete for this mapping, so there are no findings to acknowledge — movement stays refused until the check succeeds.",
          phi: gate,
        });
      }
      if (parsed.data.signature !== gate.classification.signature) {
        return res.status(409).json({
          error:
            "The PHI findings changed since you reviewed them — review the current findings and acknowledge again.",
          phi: gate,
        });
      }

      const actor = auditActor(req);
      const ack = await upsertMovementPhiAck({
        mappingId,
        signature: gate.classification.signature,
        acknowledgedBy: actor.username,
        acknowledgedByUserId: actor.userId,
        triggers: gate.classification.triggers,
        note: parsed.data.note?.trim() ? parsed.data.note.trim() : null,
      });
      invalidateMovementPhiCache();

      const auditWarning = await appendMovementAudit({
        jobId: null,
        userId: actor.userId,
        username: actor.username,
        action: "qvd_registry_changed",
        details: {
          op: "movement_phi_acknowledged",
          mappingId,
          filenamePattern: entry.filenamePattern,
          signature: ack.signature,
          findings: gate.classification.triggers.map(
            (t) => `${t.surface}:${t.class}:${t.count}`,
          ),
          notePresent: ack.note !== null,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });

      // Re-decide with the fresh ack so the response is render-ready.
      const refreshed = await evaluateMovementPhiForEntry(scopeFromRequest(req), entry);
      res.json({
        ok: true,
        phi: refreshed,
        ...(auditWarning ? { auditWarning } : {}),
      });
    }),
  );

  /**
   * Task #493 — one-click compliance evidence pack (PDF or CSV).
   * Admin-only: the pack aggregates usernames, acknowledgment notes, and
   * audit-row references. Raw provider error text NEVER enters the pack
   * (probe-message export boundary) — the builder substitutes constant
   * sanitized sentences and export-sanitized verification records.
   */
  app.get(
    "/api/admin/fabric-movement/evidence-pack",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const format = req.query.format === "csv" ? "csv" : "pdf";
      const mappingIdFilter =
        typeof req.query.mappingId === "string" && req.query.mappingId.trim().length > 0
          ? req.query.mappingId.trim()
          : null;

      const [allEntries, state, config, policy] = await Promise.all([
        storage.listQvdRegistry(),
        getMovementState(),
        getMovementConfig(),
        loadMovementPolicy(),
      ]);
      const entries = mappingIdFilter
        ? allEntries.filter((e) => e.id === mappingIdFilter)
        : allEntries.slice();
      if (mappingIdFilter && entries.length === 0) {
        return res.status(404).json({ error: "No such mapping in the QVD source registry" });
      }
      entries.sort((a, b) =>
        a.filenamePattern === b.filenamePattern
          ? a.id.localeCompare(b.id)
          : a.filenamePattern.localeCompare(b.filenamePattern),
      );

      // Evidence must reflect NOW — the PHI gates bypass their TTL'd
      // snapshot cache outright, and the landing facts come from the
      // version-validated read (Task #504): a memo serve there is
      // provably equivalent to a rescan, because any input write bumps
      // the version token in the same transaction. A landing facts read
      // failure must not kill the compliance artifact (the PHI gate
      // columns already fail closed to "error" on their own read), and
      // its raw error text must not surface through a 500 — the pack
      // renders with no landing facts, which is the honest state. But
      // freshness must NOT be assessed against the resulting empty map:
      // that would turn the IO error into "no newer source copy is
      // recorded". On a failed read every row's freshness is null — not
      // assessed.
      let landingReadFailed = false;
      const [gates, landing] = await Promise.all([
        evaluateMovementPhi(scopeFromRequest(req), entries, { fresh: true }),
        landingFactsByEntryId(req, entries).catch((err: unknown) => {
          landingReadFailed = true;
          // eslint-disable-next-line no-console
          console.error(
            `[fabricMovement] evidence pack: landing facts read failed (raw detail stays in this log only): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return new Map() as Awaited<ReturnType<typeof landingFactsByEntryId>>;
        }),
      ]);

      // Audit references: scan the most recent registry-change rows and
      // keep the movement-family ops for the packed mappings. The scan
      // bound is finite and DISCLOSED in the pack (auditScanNote) — this
      // cites recent chain rows, it does not re-list all history.
      const AUDIT_SCAN_CAP = 2000;
      const auditRows = await storage.getAuditLogs({
        action: "qvd_registry_changed",
        limit: AUDIT_SCAN_CAP,
      });
      const wantedIds = new Set(entries.map((e) => e.id));
      const refsByMapping = new Map<string, MovementEvidenceAuditRef[]>();
      auditRows.forEach((row) => {
        const details = row.details as { op?: unknown; mappingId?: unknown } | null;
        const op = typeof details?.op === "string" ? details.op : null;
        const rowMappingId = typeof details?.mappingId === "string" ? details.mappingId : null;
        if (!op || !op.startsWith("movement_") || !rowMappingId) return;
        if (!wantedIds.has(rowMappingId)) return;
        const list = refsByMapping.get(rowMappingId) ?? [];
        list.push({
          auditId: String(row.id),
          op,
          at: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
          username: row.username ?? null,
          rowHashPrefix: (row.rowHash ?? "").slice(0, 16),
        });
        refsByMapping.set(rowMappingId, list);
      });

      const actor = auditActor(req);
      const generatedAtIso = new Date().toISOString();
      const packNowMs = Date.parse(generatedAtIso);
      const pack = buildMovementEvidencePack({
        generatedAt: generatedAtIso,
        generatedBy: actor.username,
        scopePattern: mappingIdFilter
          ? (entries[0]?.filenamePattern ?? mappingIdFilter)
          : null,
        policy,
        config: config ? { workspaceId: config.workspaceId, enabled: config.enabled } : null,
        auditRowsScanned: auditRows.length,
        auditScanCap: AUDIT_SCAN_CAP,
        mappings: entries.map((e) => {
          const support = movementSupportFor(e.upstreamKind, e.upstreamConfig);
          const s = state[e.id];
          return {
            mappingId: e.id,
            filenamePattern: e.filenamePattern,
            kindLabel: movementKindLabel(e.upstreamKind),
            supportStatus: support.status,
            ...(support.notes[0] ? { supportNote: support.notes[0] } : {}),
            landingTable: landing.get(e.id)?.lakehouseTable ?? null,
            gate: gates.get(e.id) ?? null,
            // Task #500 — freshness rides into the pack so a compliance
            // reader sees not just "moved" but whether the landing is
            // still current against persisted source facts.
            freshness: landingReadFailed
              ? null
              : assessFreshnessForMapping(s, landing.get(e.id), packNowMs),
            item: s?.itemId
              ? {
                  itemId: s.itemId,
                  displayName: s.displayName,
                  createdAt: s.createdAt,
                  sourceBinding: s.sourceBinding,
                  ...(s.adopted ? { adopted: true } : {}),
                  ...(s.phi ? { phi: s.phi } : {}),
                  ...(s.lastRun
                    ? {
                        lastRun: {
                          jobInstanceId: s.lastRun.jobInstanceId,
                          status: s.lastRun.status,
                          startedAt: s.lastRun.startedAt,
                          ...(s.lastRun.startTimeUtc
                            ? { startTimeUtc: s.lastRun.startTimeUtc }
                            : {}),
                          ...(s.lastRun.endTimeUtc ? { endTimeUtc: s.lastRun.endTimeUtc } : {}),
                        },
                      }
                    : {}),
                  ...(s.verification ? { verification: s.verification } : {}),
                }
              : null,
            auditRefs: refsByMapping.get(e.id) ?? [],
          };
        }),
      });

      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const clientInfo = getClientInfo(req);
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: {
          op: "movement_evidence_pack",
          format,
          scope: mappingIdFilter ? "mapping" : "estate",
          ...(mappingIdFilter ? { mappingId: mappingIdFilter } : {}),
          mappingCount: pack.totals.mappings,
        },
        ...clientInfo,
      });

      if (format === "csv") {
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="vizshift-movement-evidence-${stamp}.csv"`,
        );
        return res.send(renderMovementEvidenceCsv(pack));
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="vizshift-movement-evidence-${stamp}.pdf"`,
      );
      res.send(renderMovementEvidencePdf(pack));
    }),
  );
}
