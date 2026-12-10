/**
 * Fabric Warehouse probe sign-in modes (Task #418).
 *
 * The registry probe signs into a Fabric workspace SQL endpoint with
 * Microsoft Entra ID. Three modes are supported, all landing on the
 * same TDS access-token hand-off:
 *
 *   - `client_secret`  — app registration + client secret (the original
 *                        mode; tedious acquires the token itself via
 *                        `azure-active-directory-service-principal-secret`).
 *   - `certificate`    — app registration + PEM certificate. No shared
 *                        secret is stored; works from ANY host, incl.
 *                        on-prem installs.
 *   - `default_azure`  — the VizShift host's own Azure identity
 *                        (managed identity, or AZURE_* environment
 *                        variables via `DefaultAzureCredential`). No
 *                        secret material stored at all — but it only
 *                        works when the server itself runs in Azure or
 *                        has those variables set; a plain on-prem host
 *                        cannot use it.
 *
 * This module is intentionally pure (shared client + server): the mode
 * vocabulary, the "what's missing before this credential can ever sign
 * in" check, and the dialog copy all live here so the four historical
 * tenant-ID guards (PUT, test, carry-over, validator fall-through) stay
 * in lock-step instead of drifting per call-site.
 *
 * Legacy rows: stored blobs predating this module have no `authMode` —
 * they are `client_secret` by definition (`normalizeFabricAuthMode`).
 */

export type FabricAuthMode = "client_secret" | "certificate" | "default_azure";

export const FABRIC_AUTH_MODES: readonly FabricAuthMode[] = [
  "client_secret",
  "certificate",
  "default_azure",
];

/** Absent/unknown mode reads as the legacy `client_secret`. */
export function normalizeFabricAuthMode(mode: unknown): FabricAuthMode {
  return mode === "certificate" || mode === "default_azure" ? mode : "client_secret";
}

export interface FabricSignInGap {
  code: "MISSING_TENANT_ID" | "MISSING_CERTIFICATE";
  message: string;
}

/**
 * The ONE shared "can this stored credential ever sign in?" check.
 * Returns the gap that makes sign-in impossible, or null when the
 * credential is structurally complete for its mode. `default_azure`
 * never blocks — the host identity supplies everything at runtime.
 */
export function fabricSignInBlocker(cred: {
  authMode?: string | null;
  tenantId?: string | null;
  certificatePem?: string | null;
}): FabricSignInGap | null {
  const mode = normalizeFabricAuthMode(cred.authMode ?? undefined);
  if (mode === "default_azure") return null;
  if (!cred.tenantId || !cred.tenantId.trim()) {
    return {
      code: "MISSING_TENANT_ID",
      message:
        mode === "certificate"
          ? "stored credential is missing the Entra tenant ID; re-save it with tenant ID + client ID + certificate"
          : "stored credential is missing the Entra tenant ID; re-save it with tenant ID + client ID + client secret",
    };
  }
  if (mode === "certificate" && (!cred.certificatePem || !cred.certificatePem.trim())) {
    return {
      code: "MISSING_CERTIFICATE",
      message:
        "stored credential is missing its PEM certificate; re-save it with tenant ID + client ID + certificate",
    };
  }
  return null;
}

export const FABRIC_AUTH_MODE_LABELS: Record<FabricAuthMode, string> = {
  client_secret: "Client secret",
  certificate: "Certificate",
  default_azure: "Managed identity / environment",
};

/**
 * Strip PEM material from free-form error text. A certificate bundle fed
 * to the wrong parser can be echoed back inside the exception message,
 * and a private key in an admin-visible probe note is a security-review
 * blocker. Removes the exact submitted PEM (when provided), every
 * complete `-----BEGIN … -----END …-----` block, and truncates at an
 * unterminated `-----BEGIN` so a partial key can never trail out.
 * Pure and dependency-free so both the DB-probe service (scrub at the
 * source) and the route-level redactor (defense in depth) share it.
 */
export function scrubPemMaterial(text: string, pem?: string | null): string {
  let out = text;
  const exact = pem?.trim();
  if (exact) out = out.split(exact).join("*** (pem redacted)");
  out = out.replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, "*** (pem redacted)");
  const dangling = out.indexOf("-----BEGIN");
  if (dangling !== -1) out = `${out.slice(0, dangling)}*** (pem redacted)`;
  return out;
}

/**
 * Task #433 — certificate expiry surfacing. A stored PEM's certificate
 * has a hard `notAfter` date; once it passes, every probe sign-in fails
 * with an AADSTS error. The server extracts the instant at save time
 * (never the PEM itself) and summaries carry it as `certificateNotAfter`
 * (ISO string). This classifier is the ONE place the "how close is too
 * close" threshold lives, shared by the credential-row badge (client)
 * and any server-side consumer, so the two can never disagree.
 */
export const CERTIFICATE_EXPIRY_WARNING_DAYS = 30;

export interface CertificateExpiryStatus {
  state: "expired" | "expiring_soon" | "ok";
  /**
   * Whole days until `notAfter` (floor). 0 = expires within the next
   * 24h; negative = days since it expired.
   */
  daysRemaining: number;
}

/**
 * Classify a certificate `notAfter` instant against `now`. Returns null
 * for absent/unparseable input (legacy rows saved before expiry
 * extraction existed) — callers render nothing rather than guessing.
 */
export function classifyCertificateExpiry(
  notAfter: string | null | undefined,
  now: Date = new Date(),
): CertificateExpiryStatus | null {
  if (!notAfter) return null;
  const t = Date.parse(notAfter);
  if (Number.isNaN(t)) return null;
  const msLeft = t - now.getTime();
  const daysRemaining = Math.floor(msLeft / 86_400_000);
  if (msLeft <= 0) return { state: "expired", daysRemaining };
  if (msLeft <= CERTIFICATE_EXPIRY_WARNING_DAYS * 86_400_000) {
    return { state: "expiring_soon", daysRemaining };
  }
  return { state: "ok", daysRemaining };
}

/** One-line explanations rendered in the credential dialog. */
export const FABRIC_AUTH_MODE_HELP: Record<FabricAuthMode, string> = {
  client_secret:
    "Sign in with an app registration's client secret (tenant ID + client ID + secret).",
  certificate:
    "Sign in with an app registration's certificate — no shared secret stored; works from any host, including on-prem.",
  default_azure:
    "Sign in as the VizShift host itself (managed identity or AZURE_* environment variables) — no secret stored; requires the server to run in Azure or have those variables set. A plain on-prem host cannot use this mode.",
};
