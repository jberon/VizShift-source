/**
 * PHI-aware movement gate.
 *
 * Before VizShift creates or runs a Fabric Copy job for a mapping, this
 * module classifies the mapping's stored metadata with the SAME detector
 * definitions as the outbound-AI PHI gate (classes, MRN patterns, name
 * allowlist — one definition of "what looks like PHI"), plus a
 * movement-specific check for PHI-indicative FIELD NAMES (a column named
 * `patient_ssn` carries no SSN-shaped value, but its name is the honest
 * signal the value detectors cannot see).
 *
 * Honesty rules (non-negotiable):
 *  - Three surfaces only — field names, producer load script, source
 *    metadata — all metadata VizShift already stores. The gate NEVER
 *    reads or samples data content, and every rendered verdict carries
 *    MOVEMENT_PHI_LIMITS_NOTE saying exactly that.
 *  - Findings are class COUNTS per surface. Matched text is never
 *    persisted or returned — it would itself be PHI.
 *  - A surface with nothing to examine is reported as NOT EXAMINED with
 *    a reason ("no producer load script is stored"), never silently
 *    counted as clear.
 *  - Classification failure REFUSES movement (gate "error", fail closed);
 *    an acknowledgment cannot override it, because there are no findings
 *    to acknowledge.
 *
 * Acknowledgments bind to a SIGNATURE over the exact inputs examined +
 * the findings, so editing the mapping (or the producer script changing)
 * invalidates a stored acknowledgment — the collision-dismissal
 * precedent.
 */

import { createHash } from "node:crypto";
import { storage } from "../storage";
import { classifyText, type PhiPolicy } from "./phiClassifier";
import { loadPolicy, loadMovementPolicy } from "./phiPolicyStore";
import {
  listMovementPhiAcks,
  getMovementPhiAck,
  type MovementPhiAckRecord,
} from "./fabricMovementStore";
import { landingFactsForEntries } from "./fabricMovementRuntime";
import {
  MOVEMENT_PHI_LIMITS_NOTE,
  MOVEMENT_PHI_SURFACE_LABELS,
  type MovementLandingFacts,
  type MovementPhiAckInfo,
  type MovementPhiClassification,
  type MovementPhiGateInfo,
  type MovementPhiPolicy,
  type MovementPhiStateFacts,
  type MovementPhiSurface,
  type MovementPhiSurfaceReport,
  type MovementPhiTrigger,
} from "@shared/fabricMovement";
import type { QvdRegistryEntry } from "@shared/schema";

// ─── Labels ─────────────────────────────────────────────────────────────

/** Human labels for every class a movement trigger can carry. The server
 * sends these with each trigger — the client renders them verbatim and
 * never keeps its own copy (single label source for the movement surface). */
export const MOVEMENT_PHI_CLASS_LABELS: Record<string, string> = {
  mrn: "Medical record number pattern",
  ssn: "Social Security number pattern",
  dob: "Date of birth pattern",
  us_phone: "US phone number pattern",
  email: "Email address pattern",
  name_allowlist: "Name-allowlist match",
  inline_load_rows: "Large inline data block",
  phi_indicative_field_name: "PHI-indicative field name",
};

function classLabel(cls: string): string {
  return MOVEMENT_PHI_CLASS_LABELS[cls] ?? cls;
}

// ─── PHI-indicative field names ─────────────────────────────────────────

/**
 * Conservative term list for names that indicate PHI-bearing columns in
 * a healthcare estate. Deliberately EXCLUDES broad business dimensions
 * (city, state, country, name, id) — flagging every sales table would
 * train operators to rubber-stamp acknowledgments, which is worse than
 * a narrower list. Matching is word-bounded over a normalized form
 * (camelCase split, separators → spaces, lowercased), so `PatientSSN`
 * and `patient_ssn` both match while `streetlight` does not match
 * `street`.
 */
const PHI_FIELD_NAME_TERMS = [
  "ssn",
  "social security",
  "mrn",
  "medical record",
  "dob",
  "date of birth",
  "birth date",
  "birthdate",
  "patient",
  "phone",
  "fax",
  "email",
  "e mail",
  "address",
  "street",
  "zip",
  "zipcode",
  "postal code",
  "diagnosis",
  "member id",
  "subscriber",
  "beneficiary",
  "guarantor",
  "insured",
] as const;

const PHI_FIELD_NAME_RE = new RegExp(
  `\\b(?:${PHI_FIELD_NAME_TERMS.map((t) => t.replace(/ /g, "\\s")).join("|")})\\b`,
  "i",
);

/** camelCase → spaced, separators → spaces, lowercase, collapse. */
export function normalizeFieldName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-./\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True when a single field/table name looks PHI-bearing. Each name
 * counts at most once regardless of how many terms it contains. */
export function isPhiIndicativeName(name: string): boolean {
  if (!name) return false;
  return PHI_FIELD_NAME_RE.test(normalizeFieldName(name));
}

// ─── Classification ─────────────────────────────────────────────────────

export interface MovementPhiSurfaceInputs {
  /** Column names from the converted QVD copy's header; null = none stored. */
  fieldNames: string[] | null;
  /** Producer job's load script; null = none stored. */
  loadScript: string | null;
  /** Filename pattern + upstream identity + suggested landing table. */
  metadataText: string;
  /** Names examined by the field-name heuristic on the metadata surface
   * (table names, filename pattern) — separate from free metadata text. */
  metadataNames: string[];
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function pushTrigger(
  out: MovementPhiTrigger[],
  surface: MovementPhiSurface,
  cls: string,
  count: number,
): void {
  if (count > 0) out.push({ surface, class: cls, classLabel: classLabel(cls), count });
}

/**
 * Pure: classify one mapping's surfaces. Deterministic — the signature
 * depends only on the inputs and the findings, never on time, so every
 * replica computes the same signature for the same facts.
 */
export function classifyMovementSurfaces(
  inputs: MovementPhiSurfaceInputs,
  policy: PhiPolicy,
  evaluatedAt: string,
): MovementPhiClassification {
  const triggers: MovementPhiTrigger[] = [];
  const surfaces: MovementPhiSurfaceReport[] = [];

  // Field names: value detectors over the joined names (bloom/MRN/email
  // patterns can hit inside a name) + the PHI-indicative-name heuristic.
  if (inputs.fieldNames && inputs.fieldNames.length > 0) {
    const joined = inputs.fieldNames.join("\n");
    const res = classifyText(joined, policy);
    res.matches.forEach((m) => pushTrigger(triggers, "field_names", m.class, m.count));
    const nameHits = inputs.fieldNames.filter(isPhiIndicativeName).length;
    pushTrigger(triggers, "field_names", "phi_indicative_field_name", nameHits);
    surfaces.push({
      surface: "field_names",
      surfaceLabel: MOVEMENT_PHI_SURFACE_LABELS.field_names,
      examined: true,
    });
  } else {
    surfaces.push({
      surface: "field_names",
      surfaceLabel: MOVEMENT_PHI_SURFACE_LABELS.field_names,
      examined: false,
      note: "No converted QVD copy with a column list is stored for this mapping — field names were not examined.",
    });
  }

  // Producer load script: the full detector set (INLINE blocks with many
  // rows are where literal PHI values hide in Qlik scripts).
  if (inputs.loadScript && inputs.loadScript.trim().length > 0) {
    const res = classifyText(inputs.loadScript, policy);
    res.matches.forEach((m) => pushTrigger(triggers, "load_script", m.class, m.count));
    surfaces.push({
      surface: "load_script",
      surfaceLabel: MOVEMENT_PHI_SURFACE_LABELS.load_script,
      examined: true,
    });
  } else {
    surfaces.push({
      surface: "load_script",
      surfaceLabel: MOVEMENT_PHI_SURFACE_LABELS.load_script,
      examined: false,
      note: "No producer load script is stored for this source — script text was not examined.",
    });
  }

  // Source metadata: free text through the value detectors + names
  // (filename pattern, source/landing table) through the name heuristic.
  {
    const res = classifyText(inputs.metadataText, policy);
    res.matches.forEach((m) => pushTrigger(triggers, "source_metadata", m.class, m.count));
    const nameHits = inputs.metadataNames.filter(isPhiIndicativeName).length;
    pushTrigger(triggers, "source_metadata", "phi_indicative_field_name", nameHits);
    surfaces.push({
      surface: "source_metadata",
      surfaceLabel: MOVEMENT_PHI_SURFACE_LABELS.source_metadata,
      examined: true,
    });
  }

  // Deterministic ordering for both display and signature stability.
  triggers.sort((a, b) =>
    a.surface === b.surface
      ? a.class < b.class
        ? -1
        : a.class > b.class
          ? 1
          : 0
      : a.surface < b.surface
        ? -1
        : 1,
  );

  const signature = sha256(
    JSON.stringify({
      v: 1,
      inputs: {
        field_names: inputs.fieldNames
          ? sha256(inputs.fieldNames.slice().sort().join("\n"))
          : null,
        load_script: inputs.loadScript ? sha256(inputs.loadScript) : null,
        source_metadata: sha256(
          inputs.metadataText + "\u0000" + inputs.metadataNames.slice().sort().join("\n"),
        ),
      },
      findings: triggers.map((t) => `${t.surface}:${t.class}:${t.count}`),
    }),
  );

  return {
    status: triggers.length > 0 ? "flagged" : "clear",
    triggers,
    signature,
    evaluatedAt,
    surfaces,
  };
}

// ─── Gate decision ──────────────────────────────────────────────────────

function ackInfoFor(
  classification: MovementPhiClassification,
  ack: MovementPhiAckRecord | null,
): MovementPhiAckInfo | null {
  if (!ack) return null;
  return {
    signature: ack.signature,
    acknowledgedBy: ack.acknowledgedBy,
    acknowledgedAt: ack.acknowledgedAt,
    ...(ack.note ? { note: ack.note } : {}),
    current: ack.signature === classification.signature,
  };
}

/**
 * Pure: fold classification + policy + stored acknowledgment into the
 * gate decision the routes enforce and the client renders.
 *
 *   clear                        → allow
 *   error                        → error   (fail closed; ack cannot override)
 *   flagged + block mode         → block
 *   flagged + current ack        → allow   (acknowledgment attached)
 *   flagged + stale/no ack       → require_ack
 */
export function decideMovementGate(
  classification: MovementPhiClassification,
  policy: MovementPhiPolicy,
  ack: MovementPhiAckRecord | null,
): MovementPhiGateInfo {
  const acknowledgment = ackInfoFor(classification, ack);
  const base = {
    mode: policy.mode,
    classification,
    acknowledgment,
    limitsNote: MOVEMENT_PHI_LIMITS_NOTE,
  };
  if (classification.status === "error") {
    return {
      ...base,
      gate: "error",
      reason: `The PHI check could not complete, so movement is refused (the gate fails closed): ${classification.error ?? "unknown error"}`,
    };
  }
  if (classification.status === "clear") {
    return { ...base, gate: "allow" };
  }
  if (policy.mode === "block") {
    return {
      ...base,
      gate: "block",
      reason:
        "This mapping looks PHI-bearing and the movement policy is set to block flagged mappings. An administrator can change the policy on the AI & PHI Governance page.",
    };
  }
  if (acknowledgment?.current) {
    return { ...base, gate: "allow" };
  }
  return {
    ...base,
    gate: "require_ack",
    reason: acknowledgment
      ? "The PHI findings changed after the last acknowledgment — review the current findings and acknowledge again before moving this mapping."
      : "This mapping looks PHI-bearing — review the findings and record an acknowledgment before moving it.",
  };
}

/** Freeze the gate's knowledge onto the movement item state at action time. */
export function movementPhiFactsForState(info: MovementPhiGateInfo): MovementPhiStateFacts {
  return {
    signature: info.classification.signature,
    status: info.classification.status === "flagged" ? "flagged" : "clear",
    triggers: info.classification.triggers,
    evaluatedAt: info.classification.evaluatedAt,
    mode: info.mode,
    ...(info.acknowledgment?.current
      ? {
          acknowledgedBy: info.acknowledgment.acknowledgedBy,
          acknowledgedAt: info.acknowledgment.acknowledgedAt,
        }
      : {}),
  };
}

// ─── Input assembly + evaluation ────────────────────────────────────────

type LandingScope = Parameters<typeof landingFactsForEntries>[0];

/** Upstream identity VALUES worth scanning as metadata text. Credentials
 * and REST header VALUES are never stored in VizShift, so they cannot
 * appear here by construction. */
function metadataTextFor(entry: QvdRegistryEntry, landing: MovementLandingFacts | undefined): {
  text: string;
  names: string[];
} {
  const cfg = (entry.upstreamConfig ?? {}) as Record<string, unknown>;
  const parts: string[] = [entry.filenamePattern];
  const names: string[] = [entry.filenamePattern.replace(/\.qvd$/i, "")];
  const pushStr = (v: unknown) => {
    if (typeof v === "string" && v.trim().length > 0) parts.push(v);
  };
  pushStr(cfg.server);
  pushStr(cfg.database);
  pushStr(cfg.schema);
  pushStr(cfg.table);
  pushStr(cfg.query);
  pushStr(cfg.dsn);
  pushStr(cfg.filePath);
  pushStr(cfg.url);
  pushStr(cfg.tnsName);
  pushStr(cfg.serviceName);
  if (Array.isArray(cfg.headerNames)) {
    cfg.headerNames.forEach((h) => pushStr(h));
  }
  if (typeof cfg.table === "string" && cfg.table.trim().length > 0) names.push(cfg.table);
  if (landing?.lakehouseTable) {
    parts.push(landing.lakehouseTable);
    names.push(landing.lakehouseTable);
  }
  return { text: parts.join("\n"), names };
}

/** Basename a producer-script lookup can use: the filename pattern when
 * it is a plain `.qvd` basename (no wildcards / directories). */
function scriptLookupBasename(entry: QvdRegistryEntry): string | null {
  const p = entry.filenamePattern.trim();
  if (!p || /[*?[\]]/.test(p) || p.includes("/") || p.includes("\\")) return null;
  return /\.qvd$/i.test(p) ? p : null;
}

/**
 * The ONE sentence an errored check may show anywhere outside the server
 * log. Raw failure text from the DB layer can name hosts, users, and
 * tables ("Login failed for user …") — it must never reach the snapshot,
 * refusal payloads, or the evidence pack (same boundary as probe
 * messages). The raw detail goes to the server log via `logGateFailure`.
 */
export const MOVEMENT_PHI_ERROR_TEXT =
  "The PHI check could not read this mapping's stored inputs, so movement is refused until the check succeeds.";

function logGateFailure(where: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  // eslint-disable-next-line no-console
  console.error(
    `[movementPhiGate] ${where} failed (raw detail stays in this log only): ${message}`,
  );
}

function errorClassification(evaluatedAt: string): MovementPhiClassification {
  return {
    status: "error",
    triggers: [],
    signature: "",
    evaluatedAt,
    surfaces: [],
    error: MOVEMENT_PHI_ERROR_TEXT,
  };
}

// Snapshot cache: the admin page refetches the movement snapshot every
// ~20 s while a run is followed; re-scanning every producer script each
// time buys nothing. Write paths always evaluate FRESH — this cache only
// serves the read-only snapshot, and acknowledgment writes invalidate it
// so the UI reflects an ack immediately.
interface CachedGate {
  loadedAt: number;
  byMapping: Map<string, MovementPhiGateInfo>;
}
let snapshotCache: CachedGate | null = null;
const SNAPSHOT_CACHE_TTL_MS = 30_000;

export function invalidateMovementPhiCache(): void {
  snapshotCache = null;
}

/**
 * Evaluate the PHI gate for a set of registry entries. Fail-closed at
 * every level: a per-entry classification failure yields an "error" gate
 * for that entry; a wholesale failure (policy store down, landing-facts
 * join failed) yields "error" gates for ALL requested entries. Never
 * throws.
 */
export async function evaluateMovementPhi(
  scope: LandingScope,
  entries: QvdRegistryEntry[],
  opts: { fresh?: boolean } = {},
): Promise<Map<string, MovementPhiGateInfo>> {
  const evaluatedAt = new Date().toISOString();
  const out = new Map<string, MovementPhiGateInfo>();
  if (entries.length === 0) return out;

  if (!opts.fresh && snapshotCache && Date.now() - snapshotCache.loadedAt < SNAPSHOT_CACHE_TTL_MS) {
    const cached = snapshotCache.byMapping;
    const allHit = entries.every((e) => cached.has(e.id));
    if (allHit) {
      entries.forEach((e) => {
        const hit = cached.get(e.id);
        if (hit) out.set(e.id, hit);
      });
      return out;
    }
  }

  let policy: PhiPolicy;
  let movementPolicy: MovementPhiPolicy;
  let acks: Map<string, MovementPhiAckRecord>;
  let landing: Map<string, MovementLandingFacts>;
  const scripts = new Map<string, string>();
  try {
    // Decision paths (`fresh`) read the policies straight from storage:
    // cache invalidation is process-local, so a policy flip saved on
    // another replica must still be honored here immediately.
    [policy, movementPolicy, acks, landing] = await Promise.all([
      loadPolicy({ fresh: opts.fresh === true }),
      loadMovementPolicy({ fresh: opts.fresh === true }),
      listMovementPhiAcks(),
      // Task #504 — fresh gate evaluations (write/decision paths) also
      // read the landing facts fresh, bypassing the version-checked memo;
      // snapshot evaluations may serve it (validated per call).
      landingFactsForEntries(scope, entries, { fresh: opts.fresh === true }),
    ]);
    const basenames = Array.from(
      new Set(
        entries
          .map(scriptLookupBasename)
          .filter((b): b is string => b !== null)
          .map((b) => b.toLowerCase()),
      ),
    );
    if (basenames.length > 0) {
      const producers = await storage.findJobsStoringQvds(basenames);
      producers.forEach((p) => {
        if (p.loadScript && !scripts.has(p.basename.toLowerCase())) {
          scripts.set(p.basename.toLowerCase(), p.loadScript);
        }
      });
    }
  } catch (err) {
    logGateFailure("wholesale evaluation", err);
    entries.forEach((e) => {
      out.set(
        e.id,
        decideMovementGate(
          errorClassification(evaluatedAt),
          // Policy may be the thing that failed — fail toward the
          // strictest consequence.
          { mode: "block", ackMinRole: "admin" },
          null,
        ),
      );
    });
    return out;
  }

  entries.forEach((entry) => {
    try {
      const facts = landing.get(entry.id);
      const basename = scriptLookupBasename(entry);
      const meta = metadataTextFor(entry, facts);
      const classification = classifyMovementSurfaces(
        {
          fieldNames: facts?.columns?.length ? facts.columns.map((c) => c.name) : null,
          loadScript: basename ? (scripts.get(basename.toLowerCase()) ?? null) : null,
          metadataText: meta.text,
          metadataNames: meta.names,
        },
        policy,
        evaluatedAt,
      );
      out.set(entry.id, decideMovementGate(classification, movementPolicy, acks.get(entry.id) ?? null));
    } catch (err) {
      logGateFailure(`classification for mapping ${entry.id}`, err);
      out.set(
        entry.id,
        decideMovementGate(errorClassification(evaluatedAt), movementPolicy, null),
      );
    }
  });

  if (!opts.fresh) {
    snapshotCache = { loadedAt: Date.now(), byMapping: new Map(out) };
  } else {
    // Fresh evaluations are at least as new as anything cached.
    snapshotCache = null;
  }
  return out;
}

/** Single-mapping fresh evaluation — the write paths' entry point. */
export async function evaluateMovementPhiForEntry(
  scope: LandingScope,
  entry: QvdRegistryEntry,
): Promise<MovementPhiGateInfo> {
  const map = await evaluateMovementPhi(scope, [entry], { fresh: true });
  const info = map.get(entry.id);
  // evaluateMovementPhi always sets every requested id; this is a
  // typed-narrowing fallback, not a reachable path.
  return (
    info ??
    decideMovementGate(
      errorClassification(new Date().toISOString()),
      { mode: "block", ackMinRole: "admin" },
      null,
    )
  );
}

export { getMovementPhiAck };
