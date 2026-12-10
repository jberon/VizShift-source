/**
 * Redacts well-known secret patterns out of postprocess sidecar
 * log/error text before it lands in `pbix_postprocess_jobs.error_message`
 * / `postprocess_log` / `details` (which the analyst-visible
 * "View postprocess log" dialog reads back). Covers ADO-style and
 * URL-style connection strings, bearer tokens, AWS keys, and
 * generic password/secret KV pairs. Conservative by design: any
 * unmatched text passes through verbatim so genuine TE compile
 * diagnostics are still useful.
 */

const REDACTED = "[REDACTED]";

const PATTERNS: Array<{ re: RegExp; replace: string }> = [
  // ADO-style connection-string KV pairs (case-insensitive). Order
  // matters: more specific keys first so a longer key isn't masked
  // by a shorter prefix match.
  { re: /(\b(?:Password|Pwd)\s*=\s*)([^;"'\s]+)/gi, replace: `$1${REDACTED}` },
  { re: /(\b(?:User\s*ID|UID)\s*=\s*)([^;"'\s]+)/gi, replace: `$1${REDACTED}` },
  { re: /(\b(?:AccountKey|SharedAccessKey|AccessKey|SecretKey|ApiKey|Api-Key|Authorization)\s*=\s*)([^;"'\s]+)/gi, replace: `$1${REDACTED}` },
  // Generic password=, secret=, token= occurrences in JSON / logs.
  { re: /("?(?:password|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)"?\s*[:=]\s*"?)([^",;\s}]+)/gi, replace: `$1${REDACTED}` },
  // URL-embedded credentials  scheme://user:password@host
  { re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^@\s]+)(@)/gi, replace: `$1${REDACTED}$3` },
  // Bearer tokens
  { re: /(Bearer\s+)([A-Za-z0-9._\-+/=]{16,})/gi, replace: `$1${REDACTED}` },
  // AWS access key IDs (AKIA / ASIA prefix, 16-char tail)
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: REDACTED },
];

export function redactPostprocessLog(input: string | null | undefined): string | null {
  if (input == null) return null;
  let out = String(input);
  for (const { re, replace } of PATTERNS) {
    out = out.replace(re, replace);
  }
  return out;
}

/**
 * Walks an arbitrary `details` payload (plain object / array / JSON
 * string) and applies `redactPostprocessLog` to every string leaf.
 * Returns a new object with the same structure. Defensive against
 * pre-stringified payloads (parses, redacts, leaves the caller to
 * re-stringify if they need wire form).
 */
export function redactPostprocessDetails(
  input: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (input == null) return null;
  const visit = (v: unknown): unknown => {
    if (v == null) return v;
    if (typeof v === "string") return redactPostprocessLog(v);
    if (Array.isArray(v)) return v.map(visit);
    if (typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = visit(val);
      }
      return out;
    }
    return v;
  };
  return visit(input) as Record<string, unknown>;
}
