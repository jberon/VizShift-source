/**
 * Task #416 — log-safe error summaries for server logs.
 *
 * Registry/lineage routes catch exceptions whose `message` can embed raw
 * DB-driver text: SQL Server ELOGIN lines name the attempted login,
 * Postgres 28P01 names the user, ODBC/Oracle messages can echo connection
 * attributes, and a hand-built connection string in a thrown error can
 * even carry a password. Hospital SOCs ship server logs to shared
 * Loki/Splunk tenants, so raw driver text in a `console.error` is an
 * information-disclosure path (same class as the probe-message export
 * boundary — see `docs/audit-integrity.md` and `connectionReadinessStore`).
 *
 * `logSafeError(err)` is the single wrapper every registry-family
 * `console.error` routes through:
 *   - in development it returns the error UNCHANGED (full fidelity for
 *     local debugging);
 *   - everywhere else it returns a template-built string: error name, a
 *     short machine code token when present, and a classification derived
 *     from the same fingerprints the probe-detail sanitizer uses. The raw
 *     message is only ever CONSULTED — never copied through.
 *
 * This module is a pure leaf (no imports) so scripts and services can use
 * it without dragging in storage or the express app
 * (see the CLI/server import-boundary convention).
 */

/** Single network/OS codes that are safe to surface verbatim. */
export const SAFE_NETWORK_CODE =
  /\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EPIPE|EACCES|ENOENT|EPERM)\b/;

/** Bounded "timeout after Nms" fragment emitted by our own TCP prober. */
export const TIMEOUT_FRAGMENT = /\btimeout after \d{1,7}\s?ms\b/i;

/**
 * Driver-agnostic authentication-failure fingerprints (SQL Server ELOGIN,
 * Postgres 28P01, MySQL ER_ACCESS_DENIED, Oracle ORA-01017, generic
 * wording). Matching text is summarized to a fixed sentence — the raw
 * driver text (which typically names the attempted user) is dropped.
 */
export const AUTH_FAILURE_FINGERPRINT =
  /login failed|authentication|access denied|password|invalid credentials|ELOGIN|28P01|ER_ACCESS_DENIED|ORA-01017|permission denied for/i;

/** Short bare machine codes (ELOGIN, ECONNREFUSED, 28P01, EREQUEST…). */
const SAFE_CODE_TOKEN = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * Build a log-safe one-line summary from an unknown thrown value. Every
 * returned string is our own template text; the raw message is only
 * fingerprint-tested / fixed-shape-extracted, never copied through.
 */
export function summarizeErrorForLog(err: unknown): string {
  const name =
    err instanceof Error
      ? err.name || "Error"
      : err === null
        ? "null"
        : typeof err;
  const rawCode = (err as { code?: unknown } | null | undefined)?.code;
  const codeStr =
    typeof rawCode === "string" || typeof rawCode === "number"
      ? String(rawCode)
      : "";
  const code = SAFE_CODE_TOKEN.test(codeStr) ? codeStr : "";

  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";

  let classified = "detail redacted";
  if (AUTH_FAILURE_FINGERPRINT.test(message)) {
    classified = "authentication failure (detail redacted)";
  } else {
    const network = SAFE_NETWORK_CODE.exec(message)?.[1];
    if (network) {
      classified = `network error (${network})`;
    } else {
      const timeout = TIMEOUT_FRAGMENT.exec(message)?.[0];
      if (timeout) classified = timeout.toLowerCase();
    }
  }

  return `${name}${code ? ` [${code}]` : ""}: ${classified}`;
}

/**
 * Wrapper for `console.error` args in route/service catch blocks.
 * Development keeps the raw error for debugging; every other mode
 * (production, test) gets the sanitized template summary.
 */
export function logSafeError(err: unknown): unknown {
  if (process.env.NODE_ENV === "development") return err;
  return summarizeErrorForLog(err);
}
