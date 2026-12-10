/**
 * Task #75 — Outbound PHI classifier on OpenAI calls.
 *
 * Closes assessment gap **G10**. Pre-task, the customer's threat model
 * called the "no PHI to OpenAI" property an operator assertion. This
 * module turns it into a control: every outbound OpenAI payload is
 * scanned for PHI-shaped content and either blocked, redacted, or
 * allowed-with-consent per a configurable per-org policy.
 *
 * Design notes
 * ------------
 *   * Pure module. NO storage/DB/network access here. The chokepoint
 *     wrapper in `openaiClient.ts` calls `classifyAndGate(messages,
 *     policy)` and acts on the verdict.
 *   * Detector classes are pluggable — add a `Detector` to `DETECTORS`
 *     and the rest of the pipeline (matching, redaction, audit
 *     summarization) picks it up automatically.
 *   * Detector outputs NEVER include the matched PHI substring in the
 *     return value used to build the audit-log row or the
 *     `code: "PHI_BLOCKED"` error body. Spans are kept internally for
 *     the redactor only.
 *   * Bloom filter (for the per-org name allowlist) lets us ship the
 *     bit vector without ever shipping the underlying name list. The
 *     bit vector is opaque to source code — operators upload a names
 *     file via the admin route, the server hashes it into a Bloom
 *     vector, encrypts the vector, and stores it in `app_settings`.
 */

import { createHash } from "node:crypto";

// ──────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────

export type PhiClass =
  | "mrn"
  | "ssn"
  | "dob"
  | "us_phone"
  | "email"
  | "name_allowlist"
  | "inline_load_rows";

export type PolicyMode = "block" | "redact_then_send" | "allow_with_consent";

export interface PhiPolicy {
  /** Selected mode. Default: `block`. */
  mode: PolicyMode;
  /**
   * Per-class enable toggles. A class set to `false` is skipped
   * entirely. Default: every detector enabled.
   */
  classes: Record<PhiClass, boolean>;
  /**
   * Additional MRN patterns (RegExp source strings, applied with `g`
   * + `i` flags). Defaults cover Epic-style `E1234567` and bare
   * 7–8-digit numerics that appear in PHI-bearing positions; hospital
   * sites with a different MRN shape (e.g. with a check digit) extend
   * the list via the admin UI.
   */
  mrnPatterns: string[];
  /**
   * `INLINE LOAD` blocks with > this many DATA rows are flagged. The
   * default is **0** (Task #250): any inline literal carrying ≥1 data
   * row is flagged, because a single pasted patient record is exactly
   * the un-patterned PHI the other detectors (MRN/SSN/DOB/…) can miss
   * (free-text notes, non-allowlisted names). This is fail-closed by
   * design; operators who legitimately embed small constant/mapping
   * tables raise the threshold in the admin UI (zod min 0). Combined
   * with the default `block` mode, the residual gap is explicit.
   */
  inlineLoadMaxRows: number;
  /**
   * Per-org name Bloom filter. `null` = no allowlist configured (the
   * `name_allowlist` detector is a no-op). Format:
   * `{m: bits, k: hashes, bits: base64(bytes)}`. The bit vector is
   * opaque to this module — the admin route hashes the operator's
   * names file into it.
   */
  nameBloom: BloomFilter | null;
}

export interface BloomFilter {
  /** Bit vector length. */
  m: number;
  /** Hash count (k). */
  k: number;
  /** Base64-encoded bit vector (`ceil(m/8)` bytes). */
  bits: string;
}

export interface PhiMatch {
  class: PhiClass;
  /** Number of distinct match spans found. NEVER carries PHI text. */
  count: number;
}

export interface ClassifyResult {
  matches: PhiMatch[];
  totalMatches: number;
}

export type GateAction = "pass" | "block" | "redact";

export interface GateVerdict {
  action: GateAction;
  matches: PhiMatch[];
  /**
   * When `action === 'redact'` this is the rewritten messages array
   * with PHI spans replaced by `<PHI:CLASS>` placeholders. `null`
   * otherwise.
   */
  redactedMessages: ChatMessage[] | null;
  /**
   * Human-readable reason for the verdict. Safe to log — contains
   * NO PHI. Surfaced in the structured `PHI_BLOCKED` error body and
   * the `ai_outbound_*` audit row.
   */
  reason: string;
}

/**
 * Narrow message shape the chokepoint operates on. We deliberately
 * exclude OpenAI's `tool` role + `tool_call_id`/`name` slots — every
 * caller in production code (`aiChat.ts`, `aiExpressionFixer.ts`)
 * builds plain system/user/assistant turns. Keeping the shape narrow
 * lets `toOpenAiMessages()` map this 1:1 to
 * `ChatCompletionMessageParam` with no `as any` escape hatch.
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────

export const DEFAULT_MRN_PATTERNS: string[] = [
  // Epic-style: optional prefix letter + 7 digits.
  "\\bE\\d{7}\\b",
  // Generic 7- or 8-digit numeric token in a position that suggests an
  // identifier — preceded by `MRN`, `medical record`, `patient #`, or
  // appearing alone on a line. The leading lookbehind is conservative
  // so we don't flag every order-id in a Qlik script.
  "(?:MRN|Medical\\s*Record|Patient\\s*#|Pt\\s*ID)\\s*[:#]?\\s*(\\d{7,10})",
  // Bare 9- or 10-digit numeric token between word boundaries — many
  // Hospital MRNs commonly land in this range when exported without prefix.
  // Conservative: requires non-digit on both sides AND no decimal context.
  "\\b(?<!\\.)\\d{9,10}\\b(?!\\.)",
];

// Task #250 — fail closed. Any INLINE LOAD carrying ≥1 data row is
// flagged by default; a single pasted patient record is the un-patterned
// PHI the pattern detectors can miss. Operator-tunable via the admin UI.
export const DEFAULT_INLINE_LOAD_MAX_ROWS = 0;

export function defaultPhiPolicy(): PhiPolicy {
  return {
    mode: "block",
    classes: {
      mrn: true,
      ssn: true,
      dob: true,
      us_phone: true,
      email: true,
      name_allowlist: true,
      inline_load_rows: true,
    },
    mrnPatterns: [...DEFAULT_MRN_PATTERNS],
    inlineLoadMaxRows: DEFAULT_INLINE_LOAD_MAX_ROWS,
    nameBloom: null,
  };
}

// ──────────────────────────────────────────────────────────────────
// Detectors
// ──────────────────────────────────────────────────────────────────

interface Span {
  start: number;
  end: number;
  class: PhiClass;
}

interface Detector {
  class: PhiClass;
  /** Build spans for a single content string. Pure. */
  scan(text: string, policy: PhiPolicy): Span[];
}

/** SSN: ###-##-#### (with separators) AND bare 9-digit when it appears
 * in an SSN-like context. Standalone 9-digit numerics are otherwise
 * left to the MRN detector — false-positive rate is too high to flag
 * every 9-digit string as SSN. */
const SSN_DETECTOR: Detector = {
  class: "ssn",
  scan(text) {
    const out: Span[] = [];
    const re = /\b\d{3}-\d{2}-\d{4}\b|(?:SSN|Social\s*Security)\s*[:#]?\s*(\d{9})\b/gi;
    for (const m of Array.from(text.matchAll(re))) {
      const start = m.index ?? 0;
      out.push({ start, end: start + m[0].length, class: "ssn" });
    }
    return out;
  },
};

/** Dates of birth — only when adjacent to an identifying token. A bare
 * date in a SET expression should not trigger PHI. */
const DOB_DETECTOR: Detector = {
  class: "dob",
  scan(text) {
    const out: Span[] = [];
    const re =
      /\b(?:DOB|D\.O\.B\.|Date\s*of\s*Birth|Birth\s*Date|Birthdate)\b[\s:#]*((?:\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(?:\d{4}-\d{2}-\d{2}))/gi;
    for (const m of Array.from(text.matchAll(re))) {
      const start = m.index ?? 0;
      out.push({ start, end: start + m[0].length, class: "dob" });
    }
    return out;
  },
};

/** US phone — common formats. Conservative: requires either parens or
 * a separator so a plain 10-digit numeric isn't auto-flagged. */
const US_PHONE_DETECTOR: Detector = {
  class: "us_phone",
  scan(text) {
    const out: Span[] = [];
    const re =
      /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?\d{3}[-.\s]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})(?!\d)/g;
    for (const m of Array.from(text.matchAll(re))) {
      const start = m.index ?? 0;
      out.push({ start, end: start + m[0].length, class: "us_phone" });
    }
    return out;
  },
};

/** Email addresses — RFC-lite. */
const EMAIL_DETECTOR: Detector = {
  class: "email",
  scan(text) {
    const out: Span[] = [];
    const re = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
    for (const m of Array.from(text.matchAll(re))) {
      const start = m.index ?? 0;
      out.push({ start, end: start + m[0].length, class: "email" });
    }
    return out;
  },
};

/** MRN — configurable patterns. */
const MRN_DETECTOR: Detector = {
  class: "mrn",
  scan(text, policy) {
    const out: Span[] = [];
    for (const src of policy.mrnPatterns) {
      let re: RegExp;
      try {
        re = new RegExp(src, "gi");
      } catch {
        continue; // Bad pattern — skip silently. Admin UI validates on save.
      }
      for (const m of Array.from(text.matchAll(re))) {
        const start = m.index ?? 0;
        out.push({ start, end: start + m[0].length, class: "mrn" });
      }
    }
    return out;
  },
};

/** Name allowlist via Bloom filter. Tokenizes the text on
 * non-alphabetic boundaries and probes each ≥3-char alphabetic token
 * lowercased. Conservative — Bloom false-positive rate is bounded by
 * the operator's chosen `m` and `k`. */
const NAME_DETECTOR: Detector = {
  class: "name_allowlist",
  scan(text, policy) {
    const bf = policy.nameBloom;
    if (!bf) return [];
    const out: Span[] = [];
    const re = /[A-Za-z]{3,}/g;
    for (const m of Array.from(text.matchAll(re))) {
      const tok = m[0].toLowerCase();
      if (bloomContains(bf, tok)) {
        const start = m.index ?? 0;
        out.push({ start, end: start + m[0].length, class: "name_allowlist" });
      }
    }
    return out;
  },
};

/** `INLINE LOAD ... [ ... ]` blocks with > N rows. Detects both the
 * Qlik `LOAD * INLINE [ ... ]` and the QlikView `INLINE [ ... ]`
 * syntaxes. Counts non-blank lines inside the brackets minus the
 * header. */
const INLINE_LOAD_DETECTOR: Detector = {
  class: "inline_load_rows",
  scan(text, policy) {
    const out: Span[] = [];
    const re = /\b(?:LOAD\s*\*\s*)?INLINE\s*\[([\s\S]*?)\]/gi;
    for (const m of Array.from(text.matchAll(re))) {
      const body = m[1] ?? "";
      const lines = body
        .split(/\r?\n/)
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0);
      // First line is the header; subsequent lines are data rows.
      const dataRows = Math.max(0, lines.length - 1);
      if (dataRows > policy.inlineLoadMaxRows) {
        const start = m.index ?? 0;
        out.push({ start, end: start + m[0].length, class: "inline_load_rows" });
      }
    }
    return out;
  },
};

const DETECTORS: Detector[] = [
  SSN_DETECTOR,
  DOB_DETECTOR,
  US_PHONE_DETECTOR,
  EMAIL_DETECTOR,
  MRN_DETECTOR,
  NAME_DETECTOR,
  INLINE_LOAD_DETECTOR,
];

// ──────────────────────────────────────────────────────────────────
// Bloom filter (k=4 default, sha256-derived hashes)
// ──────────────────────────────────────────────────────────────────

export function buildBloomFromNames(
  names: Iterable<string>,
  opts: { m?: number; k?: number } = {},
): BloomFilter {
  const m = Math.max(64, opts.m ?? 100_000);
  const k = Math.min(8, Math.max(1, opts.k ?? 4));
  const bytes = Buffer.alloc(Math.ceil(m / 8));
  for (const raw of Array.from(names)) {
    const tok = (raw ?? "").trim().toLowerCase();
    if (!tok) continue;
    for (const idx of bloomIndices(tok, m, k)) {
      bytes[idx >> 3] |= 1 << (idx & 7);
    }
  }
  return { m, k, bits: bytes.toString("base64") };
}

function bloomIndices(tok: string, m: number, k: number): number[] {
  // Derive up to 8 distinct 32-bit indices from a single sha256
  // (32 bytes = 8 four-byte words at offsets 0,4,...,28). `k` is
  // clamped to 8 in `buildBloomFromNames` so every probe samples a
  // distinct word — no modulo-28 wrap that would alias probe 8 onto
  // probe 1.
  const h = createHash("sha256").update(tok).digest();
  const out: number[] = [];
  const maxK = Math.min(k, 8);
  for (let i = 0; i < maxK; i++) {
    const word = h.readUInt32BE(i * 4);
    out.push(word % m);
  }
  return out;
}

export function bloomContains(bf: BloomFilter, tok: string): boolean {
  const bytes = Buffer.from(bf.bits, "base64");
  for (const idx of bloomIndices(tok, bf.m, bf.k)) {
    if (!(bytes[idx >> 3] & (1 << (idx & 7)))) return false;
  }
  return true;
}

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

/** Pure: scan a single string for every enabled PHI class. */
export function classifyText(text: string, policy: PhiPolicy): ClassifyResult {
  if (!text) return { matches: [], totalMatches: 0 };
  const counts = new Map<PhiClass, number>();
  for (const det of DETECTORS) {
    if (!policy.classes[det.class]) continue;
    const spans = det.scan(text, policy);
    if (spans.length > 0) {
      counts.set(det.class, (counts.get(det.class) ?? 0) + spans.length);
    }
  }
  const matches: PhiMatch[] = Array.from(counts.entries()).map(([c, n]) => ({
    class: c,
    count: n,
  }));
  return {
    matches,
    totalMatches: matches.reduce((s, m) => s + m.count, 0),
  };
}

function redactText(text: string, policy: PhiPolicy): string {
  if (!text) return text;
  // Collect all spans across enabled detectors.
  const spans: Span[] = [];
  for (const det of DETECTORS) {
    if (!policy.classes[det.class]) continue;
    spans.push(...det.scan(text, policy));
  }
  if (spans.length === 0) return text;
  // Sort + merge overlapping.
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) {
      if (s.end > last.end) last.end = s.end;
      // Class kept from the earlier match — fine for placeholder labeling.
    } else {
      merged.push({ ...s });
    }
  }
  // Replace from end → start so indices remain valid.
  let out = text;
  for (let i = merged.length - 1; i >= 0; i--) {
    const s = merged[i];
    const placeholder = `<PHI:${s.class.toUpperCase()}>`;
    out = out.slice(0, s.start) + placeholder + out.slice(s.end);
  }
  return out;
}

/**
 * Classify the full payload (system + user + history) and produce a
 * gate verdict per the policy mode.
 *
 *   * `block` — if any PHI is detected, action=`block` and the wrapper
 *     refuses the OpenAI call. The structured error returned to the
 *     caller carries only the matched class names + counts (no PHI).
 *   * `redact_then_send` — rewrite every matched span in every message
 *     to `<PHI:CLASS>`, surface the redacted messages, and proceed.
 *   * `allow_with_consent` — pass through. The caller is expected to
 *     have asserted consent at the route layer; if no PHI is detected
 *     this mode behaves like `pass` either way. The verdict still
 *     reports matches so the audit row records what was sent.
 *
 * NEVER mutates `messages`. Returns a new array on the redact path.
 */
export function classifyAndGate(
  messages: ChatMessage[],
  policy: PhiPolicy,
): GateVerdict {
  const counts = new Map<PhiClass, number>();
  for (const msg of messages) {
    const r = classifyText(typeof msg.content === "string" ? msg.content : "", policy);
    for (const m of r.matches) {
      counts.set(m.class, (counts.get(m.class) ?? 0) + m.count);
    }
  }
  const matches: PhiMatch[] = Array.from(counts.entries()).map(([c, n]) => ({
    class: c,
    count: n,
  }));
  const total = matches.reduce((s, m) => s + m.count, 0);

  if (total === 0) {
    return {
      action: "pass",
      matches: [],
      redactedMessages: null,
      reason: "no_phi_detected",
    };
  }

  if (policy.mode === "block") {
    return {
      action: "block",
      matches,
      redactedMessages: null,
      reason: "phi_detected_policy_block",
    };
  }

  if (policy.mode === "redact_then_send") {
    const redacted = messages.map((m) => ({
      ...m,
      content: redactText(typeof m.content === "string" ? m.content : "", policy),
    }));
    return {
      action: "redact",
      matches,
      redactedMessages: redacted,
      reason: "phi_detected_redacted_then_sent",
    };
  }

  // allow_with_consent
  return {
    action: "pass",
    matches,
    redactedMessages: null,
    reason: "phi_detected_consent_allowed",
  };
}

/** Structured error class thrown by the chokepoint when policy=block. */
export class PhiBlockedError extends Error {
  readonly code = "PHI_BLOCKED" as const;
  readonly statusCode = 451; // Unavailable For Legal Reasons
  readonly patternClasses: PhiClass[];
  readonly matches: PhiMatch[];
  /** Optional refusal reason — e.g. "consent_required" on the
   *  allow_with_consent path when the caller didn't attest. Surfaced
   *  in the structured 451 body so the UI can prompt for consent. */
  readonly reason: string | undefined;
  constructor(matches: PhiMatch[], reason?: string) {
    super(
      "Outbound request blocked by PHI policy. Matched classes: " +
        matches.map((m) => m.class).join(", "),
    );
    this.name = "PhiBlockedError";
    this.matches = matches;
    this.patternClasses = matches.map((m) => m.class);
    this.reason = reason;
  }
}
