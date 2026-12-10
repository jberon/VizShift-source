import type { Request, Response } from "express";
import { safeReqHeader, safeReqIp } from "../../lib/reqContext";
import { scrubPemMaterial } from "@shared/fabricProbeAuth";
import type { AuditWritePayload } from "../../audit/chain";
import { storage, type IStorage } from "../../storage";

/**
 * Task #361 — probe-credential impact of a kind/config change.
 *
 * Stored probe credentials are keyed by `<kind>:<host>:<port>` of the
 * OLD endpoint, so a retarget strands them: the next Validate run
 * silently degrades from "ok (signed in)" to "reachable (sign-in not
 * verified)". Write responses carry this impact object so the UI can
 * prompt for (or carry over) credentials as part of the retarget flow
 * instead of leaving the admin to notice the downgrade on their own.
 */
export interface ProbeCredentialImpact {
  previousFingerprint: string | null;
  newFingerprint: string | null;
  previousHadCredential: boolean;
  newHasCredential: boolean;
  /** Entry had credentialed validation before this move and lost it. */
  credentialLost: boolean;
  /**
   * Same-kind move where the stored secret could plausibly sign in to
   * the new endpoint (e.g. Fabric → Fabric). Cross-kind moves are never
   * carry-eligible — an on-prem SQL login can't sign in to a Fabric
   * workspace endpoint.
   */
  carryEligible: boolean;
}

export interface RegistryActor {
  id: string | null;
  username: string | null;
  role: string | null;
}

/**
 * The single registry boundary for the Passport-authenticated actor.
 * Registry handlers sit behind requireAuth, but nullable fields preserve the
 * existing defensive attribution behavior in direct handler tests.
 */
export function currentActor(req: Request): RegistryActor {
  return {
    id: req.user?.id ?? null,
    username: req.user?.username ?? null,
    role: req.user?.role ?? null,
  };
}

export function reject(res: Response, status: number, message: string, code?: string) {
  return res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

export function registryRequestMetadata(req: Request) {
  return {
    ipAddress: safeReqIp(req),
    userAgent: safeReqHeader(req, "user-agent"),
  };
}

export function registryAuditPayload(
  req: Request,
  details: Record<string, unknown>,
  jobId: string | null = null,
) {
  const actor = currentActor(req);
  return {
    jobId,
    userId: actor.id,
    username: actor.username,
    action: "qvd_registry_changed" as const,
    details,
    ...registryRequestMetadata(req),
  };
}

/** Atomically commit a registry DB mutation and arbitrary chained audit rows. */
export async function auditedRegistryTransaction<T>(
  mutate: (transactionalStorage: IStorage) => Promise<T>,
  buildAudits: (result: T) => AuditWritePayload[],
): Promise<T> {
  return storage.runAuditedMutation(mutate, buildAudits);
}

/** qvd_registry_changed single-row convenience wrapper. */
export async function auditedRegistryMutation<T>(
  req: Request,
  mutate: (transactionalStorage: IStorage) => Promise<T>,
  details: (result: T) => Record<string, unknown> | null,
): Promise<T> {
  return auditedRegistryTransaction(mutate, (result) => {
    const auditDetails = details(result);
    return auditDetails ? [registryAuditPayload(req, auditDetails)] : [];
  });
}

/** Redact submitted and structural connection secrets from surfaced text. */
export function redactSecretsFromText(
  text: string,
  ...secrets: (string | undefined)[]
): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join("***");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      const escaped = encoded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(escaped, "gi"), "***");
    }
  }
  out = scrubPemMaterial(out);
  out = out.replace(/\b(password|pwd)\s*=\s*("[^"]*"|'[^']*'|[^;\s]*)/gi, "$1=***");
  out = out.replace(/(:\/\/[^:/@\s]+:)[^@\s]+@/g, "$1***@");
  return out.length > 1000 ? `${out.slice(0, 1000)}… (truncated)` : out;
}