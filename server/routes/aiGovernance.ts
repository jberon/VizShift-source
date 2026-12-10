/**
 * Task #75 — Admin endpoints for the outbound PHI policy.
 *
 * All routes are admin-only, audited, and CSRF-protected via the
 * global `X-Requested-With` requirement on writes. The policy edit
 * itself emits `phi_outbound_policy_changed` so policy churn lands
 * in the SHA-256 hash chain alongside the enforcement events
 * (`ai_outbound_blocked` / `ai_outbound_redacted`) it governs.
 *
 * Endpoints:
 *   GET    /api/admin/phi-policy           — current policy snapshot
 *                                            (Bloom bits omitted —
 *                                            only `nameAllowlistConfigured`
 *                                            boolean is exposed)
 *   PUT    /api/admin/phi-policy           — replace mode/classes/
 *                                            mrnPatterns/inlineLoadMaxRows
 *   PUT    /api/admin/phi-policy/names     — upload a names file (one
 *                                            name per line); server
 *                                            hashes into a Bloom vector
 *                                            and persists encrypted
 *   DELETE /api/admin/phi-policy/names     — clear the Bloom vector
 *   POST   /api/admin/phi-policy/test      — dry-run: classify a sample
 *                                            payload against the active
 *                                            policy and return the verdict
 *                                            (no OpenAI call made)
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  buildBloomFromNames,
  classifyAndGate,
  defaultPhiPolicy,
  type PhiClass,
  type PhiPolicy,
  type PolicyMode,
} from "../services/phiClassifier";
import {
  invalidate as invalidatePolicyCache,
  loadPolicy,
  loadMovementPolicy,
  saveBloom,
  savePolicy,
  saveMovementPolicy,
  defaultMovementPhiPolicy,
} from "../services/phiPolicyStore";
import { invalidateMovementPhiCache } from "../services/movementPhiGate";

const PHI_CLASSES: readonly PhiClass[] = [
  "mrn",
  "ssn",
  "dob",
  "us_phone",
  "email",
  "name_allowlist",
  "inline_load_rows",
] as const;

const policySchema = z.object({
  mode: z.enum(["block", "redact_then_send", "allow_with_consent"]),
  classes: z
    .object({
      mrn: z.boolean(),
      ssn: z.boolean(),
      dob: z.boolean(),
      us_phone: z.boolean(),
      email: z.boolean(),
      name_allowlist: z.boolean(),
      inline_load_rows: z.boolean(),
    })
    .strict(),
  mrnPatterns: z
    .array(
      z
        .string()
        .min(1)
        .max(500)
        .refine(
          (s) => {
            try {
              new RegExp(s);
              return true;
            } catch {
              return false;
            }
          },
          { message: "Invalid regular expression" },
        ),
    )
    .min(1)
    .max(50),
  inlineLoadMaxRows: z.number().int().min(0).max(10_000),
});

const namesUploadSchema = z.object({
  names: z.array(z.string().min(1).max(200)).min(1).max(2_000_000),
  bloomBits: z.number().int().min(1024).max(10_000_000).optional(),
  bloomHashes: z.number().int().min(1).max(8).optional(),
});

const testSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().max(50_000),
      }),
    )
    .min(1)
    .max(50),
});

function snapshot(p: PhiPolicy) {
  return {
    mode: p.mode,
    classes: p.classes,
    mrnPatterns: p.mrnPatterns,
    inlineLoadMaxRows: p.inlineLoadMaxRows,
    nameAllowlistConfigured: p.nameBloom !== null,
    nameAllowlistBits: p.nameBloom?.m ?? null,
    nameAllowlistHashes: p.nameBloom?.k ?? null,
  };
}

/**
 * Task #496 — audit-safe description of the stored name-allowlist state:
 * whether a Bloom vector was configured plus its sizing parameters. The
 * bit vector itself stays encrypted at rest and MUST never enter audit
 * rows (it is derived from a sensitive names file).
 */
function bloomAuditState(
  p: PhiPolicy,
): { configured: true; bloomBits: number; bloomHashes: number } | { configured: false } {
  return p.nameBloom
    ? { configured: true, bloomBits: p.nameBloom.m, bloomHashes: p.nameBloom.k }
    : { configured: false };
}

export function registerAiGovernanceRoutes(app: Express): void {
  app.get(
    "/api/admin/phi-policy",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const [policy, movement] = await Promise.all([loadPolicy(), loadMovementPolicy()]);
      res.json({
        ...snapshot(policy),
        defaults: snapshot(defaultPhiPolicy()),
        classes_meta: PHI_CLASSES,
        // Task #493 — the movement gate's CONSEQUENCE policy (the
        // detector definitions above are shared with it).
        movement,
        movement_defaults: defaultMovementPhiPolicy(),
      });
    }),
  );

  /**
   * Task #493 — movement-gate consequence policy. Separate PUT so the
   * outbound-AI policy and the movement policy cannot clobber each other;
   * the detectors stay shared. Audited under the existing
   * `phi_outbound_policy_changed` action with a distinguishing field —
   * policy churn stays on the audit chain without a new action (the
   * sqlite CHECK-constraint baseline is immovable).
   */
  app.put(
    "/api/admin/phi-policy/movement",
    requireRole("admin"),
    validate(
      z.object({
        mode: z.enum(["warn_and_acknowledge", "block"]),
        ackMinRole: z.enum(["admin", "analyst"]),
      }),
    ),
    asyncHandler(async (req: Request, res: Response) => {
      const body = req.body as {
        mode: "warn_and_acknowledge" | "block";
        ackMinRole: "admin" | "analyst";
      };
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      // Task #495 — the audited "previous" must reflect STORAGE, not this
      // replica's cache: with 2+ replicas, another pod's save within the
      // 60 s TTL would otherwise make this audit row misstate the prior
      // policy. Same replica rule as the enforcement paths (Task #494).
      const previous = await loadMovementPolicy({ fresh: true });
      await saveMovementPolicy({ mode: body.mode, ackMinRole: body.ackMinRole }, userId);
      invalidateMovementPhiCache();
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "phi_outbound_policy_changed",
        details: {
          field: "movement_gate",
          previous: { mode: previous.mode, ackMinRole: previous.ackMinRole },
          next: { mode: body.mode, ackMinRole: body.ackMinRole },
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      res.json(await loadMovementPolicy());
    }),
  );

  app.put(
    "/api/admin/phi-policy",
    requireRole("admin"),
    validate(policySchema),
    asyncHandler(async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof policySchema>;
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      // Task #495 — read-through for the audit trail's "previous" (see the
      // movement PUT above): a stale cached copy here would corrupt the
      // compliance record of what the policy actually was before this save.
      const previous = await loadPolicy({ fresh: true });
      await savePolicy(
        {
          mode: body.mode as PolicyMode,
          classes: body.classes,
          mrnPatterns: body.mrnPatterns,
          inlineLoadMaxRows: body.inlineLoadMaxRows,
        },
        userId,
      );
      // Movement-gate classifications embed these detector definitions —
      // drop the movement snapshot cache so cached verdicts don't outlive
      // the policy that produced them. (Decision paths re-read the policy
      // from storage regardless; this keeps the admin page honest too.)
      invalidateMovementPhiCache();
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "phi_outbound_policy_changed",
        details: {
          field: "policy",
          previous: {
            mode: previous.mode,
            classes: previous.classes,
            inlineLoadMaxRows: previous.inlineLoadMaxRows,
            mrnPatternCount: previous.mrnPatterns.length,
          },
          next: {
            mode: body.mode,
            classes: body.classes,
            inlineLoadMaxRows: body.inlineLoadMaxRows,
            mrnPatternCount: body.mrnPatterns.length,
          },
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      const next = await loadPolicy();
      res.json(snapshot(next));
    }),
  );

  app.put(
    "/api/admin/phi-policy/names",
    requireRole("admin"),
    validate(namesUploadSchema),
    asyncHandler(async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof namesUploadSchema>;
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      // Task #496 — the audited "previous" must reflect STORAGE, not this
      // replica's 60 s cache (same replica rule as the policy PUTs above,
      // Task #495): another pod's upload/clear within the TTL would
      // otherwise make this audit row misstate the prior allowlist.
      const previous = bloomAuditState(await loadPolicy({ fresh: true }));
      const bloom = buildBloomFromNames(body.names, {
        m: body.bloomBits,
        k: body.bloomHashes,
      });
      await saveBloom(bloom, userId);
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "phi_outbound_policy_changed",
        details: {
          field: "nameBloom",
          previous,
          nameCount: body.names.length,
          bloomBits: bloom.m,
          bloomHashes: bloom.k,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      res.json({
        ok: true,
        bloomBits: bloom.m,
        bloomHashes: bloom.k,
      });
    }),
  );

  app.delete(
    "/api/admin/phi-policy/names",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      // Task #496 — same fresh-read rule as the names PUT: the audited
      // "previous" reflects storage, not this replica's cache.
      const previous = bloomAuditState(await loadPolicy({ fresh: true }));
      await saveBloom(null, userId);
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "phi_outbound_policy_changed",
        details: { field: "nameBloom", cleared: true, previous },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/admin/phi-policy/test",
    requireRole("admin"),
    validate(testSchema),
    asyncHandler(async (req: Request, res: Response) => {
      // Re-read fresh policy so an admin testing immediately after a
      // PUT sees the new state regardless of cache TTL.
      invalidatePolicyCache();
      const policy = await loadPolicy();
      const body = req.body as z.infer<typeof testSchema>;
      const verdict = classifyAndGate(body.messages, policy);
      // Strip redactedMessages from the response — the dry-run is for
      // verifying the verdict, not for echoing back an analyst-pasted
      // PHI sample with placeholder substitutions (which would still
      // contain non-matched text the analyst pasted).
      res.json({
        action: verdict.action,
        matches: verdict.matches,
        reason: verdict.reason,
        wouldHaveRedacted: verdict.action === "redact",
      });
    }),
  );
}
