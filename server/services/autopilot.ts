/**
 * Auto-pilot — zero-touch conversion delivery.
 *
 * When auto-pilot is enabled and a *completed* conversion job is zero-touch
 * ready (triage verdict `auto_ready`), advance it through the approval workflow
 * up to the configured ceiling. Every move goes through the SAME governed
 * `transition()` service used by the human REST routes, so each transition
 * writes a `conversion_approvals` history row AND a SHA-256-chained audit row —
 * governance and forensics are fully preserved.
 *
 * Hard guarantees:
 *   - Auto-pilot NEVER reaches `approved`. Final approval is an admin/HIPAA
 *     accountability action; the ceiling is capped at `reviewed`.
 *   - Auto-pilot NEVER touches terminal (`approved` | `rejected`) jobs.
 *   - It only moves FORWARD along draft → submitted → reviewed.
 *   - It NEVER throws — any failure returns `{ applied: false }` so it can be
 *     called best-effort from the worker without wedging the committed terminal
 *     state.
 *   - Transitions are attributed to the `auto-pilot` system actor (userId null,
 *     so no FK to a real user), and a single `autopilot_advanced` audit anchor
 *     records the full decision.
 */
import type { ApprovalState } from "@shared/schema";
import { storage } from "../storage";
import { triageJob } from "./conversionTriage";
import { transition } from "./conversionApproval";
import { appendAuditLog } from "../audit/chain";
import { loadAutopilotConfig, type AutopilotConfig, type AutopilotTarget } from "./autopilotSettings";

const AUTOPILOT_ACTOR = { userId: null, username: "auto-pilot" } as const;

/** Ordered forward path auto-pilot may drive. `approved` is intentionally absent. */
const FORWARD_PATH: ApprovalState[] = ["draft", "submitted", "reviewed"];

/**
 * Pure: ordered list of states to transition *into* to move `current` up to
 * `target`. Empty when there is nothing to do — already at/past target, or the
 * job is terminal (`approved`/`rejected`).
 */
export function planAutopilotPath(current: ApprovalState, target: AutopilotTarget): ApprovalState[] {
  if (current === "approved" || current === "rejected") return [];
  const currentIdx = FORWARD_PATH.indexOf(current);
  const targetIdx = FORWARD_PATH.indexOf(target);
  if (currentIdx < 0 || targetIdx < 0 || targetIdx <= currentIdx) return [];
  return FORWARD_PATH.slice(currentIdx + 1, targetIdx + 1);
}

export type AutopilotOutcome =
  | { applied: false; reason: string; verdict?: string }
  | {
      applied: true;
      from: ApprovalState;
      to: ApprovalState;
      steps: ApprovalState[];
      verdict: "auto_ready";
      reasons: string[];
    };

export interface ApplyAutopilotOptions {
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Injectable so callers/tests can avoid a redundant settings read. */
  config?: AutopilotConfig;
  expectedGeneration?: number;
  assertCurrentGeneration?: () => Promise<void>;
  writeAudit?: (payload: Parameters<typeof appendAuditLog>[0]) => Promise<unknown>;
}

export async function applyAutopilot(
  jobId: string,
  opts: ApplyAutopilotOptions = {},
): Promise<AutopilotOutcome> {
  try {
    await opts.assertCurrentGeneration?.();
    const config = opts.config ?? (await loadAutopilotConfig()).config;
    if (!config.enabled) return { applied: false, reason: "autopilot_disabled" };

    const job = await storage.getConversionJob(jobId);
    if (!job) return { applied: false, reason: "job_not_found" };

    const triage = triageJob({
      status: job.status,
      conversionReport: job.conversionReport ?? null,
    });
    if (triage.verdict !== "auto_ready") {
      return { applied: false, reason: "not_auto_ready", verdict: triage.verdict };
    }

    const from = (job.approvalState ?? "draft") as ApprovalState;
    const steps = planAutopilotPath(from, config.target);
    if (steps.length === 0) {
      return { applied: false, reason: "already_at_or_past_target", verdict: triage.verdict };
    }

    const reasonText =
      "Auto-pilot: zero-touch ready — no flagged expressions, placeholder visuals, manual data sources, or errors";

    let last: ApprovalState = from;
    for (const to of steps) {
      await opts.assertCurrentGeneration?.();
      await transition({
        jobId,
        to,
        actor: AUTOPILOT_ACTOR,
        reason: reasonText,
        ipAddress: opts.ipAddress ?? null,
        userAgent: opts.userAgent ?? null,
        expectedGeneration: opts.expectedGeneration,
      });
      last = to;
    }

    // Single forensic anchor summarizing the automated decision. Best-effort:
    // the per-transition audit rows are the durable record.
    try {
      await opts.assertCurrentGeneration?.();
      await (opts.writeAudit ?? appendAuditLog)({
        jobId,
        action: "autopilot_advanced",
        details: { from, to: last, target: config.target, verdict: triage.verdict, signals: triage.signals },
        ipAddress: opts.ipAddress ?? null,
        userAgent: opts.userAgent ?? null,
        userId: null,
        username: "auto-pilot",
      });
    } catch {
      /* audit anchor best-effort */
    }

    return { applied: true, from, to: last, steps, verdict: "auto_ready", reasons: triage.reasons };
  } catch (error) {
    if (error instanceof Error && error.name === "ConversionLeaseLostError") throw error;
    return { applied: false, reason: "error" };
  }
}
