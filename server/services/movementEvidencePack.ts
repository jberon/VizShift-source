/**
 * Task #493 — compliance evidence pack for VizShift-driven data movement.
 *
 * One click produces an audit-ready artifact (PDF or CSV) answering, for
 * the whole estate or one mapping: what CAN move, what the PHI check
 * found on each mapping's stored metadata, who acknowledged what and
 * when, what actually MOVED (Microsoft-reported run facts only), what
 * arrival verification concluded, and which tamper-evident audit rows
 * record each step.
 *
 * Honesty rules (this file is a compliance surface — they are the spec):
 *  - PHI wording NEVER claims data content was scanned. Every rendering
 *    carries MOVEMENT_PHI_LIMITS_NOTE verbatim.
 *  - Run facts are Microsoft-reported: duration appears ONLY when both
 *    startTimeUtc and endTimeUtc exist; otherwise "—", never a locally
 *    clocked estimate.
 *  - Raw provider/driver error text never enters the pack (probe-message
 *    export boundary). A Failed run gets a CONSTANT sanitized sentence;
 *    verifications ride through verificationForExport (reasonDetail
 *    stripped).
 *  - Zero movement renders as an explicit "nothing moved via VizShift"
 *    statement — a documented state, not an error or an empty file.
 *  - The audit-reference scan bound is stated in the pack itself: refs
 *    come from the most recent N registry-change audit rows, and the
 *    pack says so instead of implying an exhaustive history.
 *
 * The builder is PURE (data in, pack out) so tests exercise it without
 * storage; the route assembles inputs.
 */

import {
  MOVEMENT_PHI_LIMITS_NOTE,
  MOVEMENT_PHI_MODE_LABELS,
  MOVEMENT_PHI_SURFACE_LABELS,
  verificationForExport,
  type MovementPhiGateInfo,
  type MovementPhiPolicy,
  type MovementPhiStateFacts,
  type MovementVerificationRecord,
  type MovementVerificationExport,
} from "@shared/fabricMovement";
import type { MovementFreshnessAssessment } from "@shared/movementFreshness";
import { csvField } from "@shared/csv";

// ─── Input / output shapes ──────────────────────────────────────────────

export interface MovementEvidenceAuditRef {
  auditId: string;
  op: string;
  at: string;
  username: string | null;
  /** First 16 hex chars of the tamper-evident row hash — enough to
   * locate the row for a chain verification without reprinting it. */
  rowHashPrefix: string;
}

export interface MovementEvidenceRunFacts {
  jobInstanceId: string;
  /** Microsoft's job-instance status verbatim. */
  status: string;
  startedAt: string;
  startTimeUtc?: string;
  endTimeUtc?: string;
  /** Derived from the two Microsoft timestamps ONLY; null = not derivable. */
  durationText: string | null;
  /** Constant sanitized sentence when status === Failed; never raw text. */
  failureNote: string | null;
}

export interface MovementEvidenceItemFacts {
  itemId: string;
  displayName: string;
  createdAt: string;
  sourceBinding: string;
  adopted: boolean;
  /** PHI facts frozen when the gate let the latest action through. */
  phiAtAction: MovementPhiStateFacts | null;
  lastRun: MovementEvidenceRunFacts | null;
  verification: MovementVerificationExport | null;
}

export interface MovementEvidenceMappingInput {
  mappingId: string;
  filenamePattern: string;
  kindLabel: string;
  supportStatus: "supported" | "unsupported" | "not_applicable";
  supportNote?: string;
  landingTable: string | null;
  gate: MovementPhiGateInfo | null;
  item: {
    itemId: string;
    displayName: string;
    createdAt: string;
    sourceBinding: string;
    adopted?: boolean;
    phi?: MovementPhiStateFacts;
    lastRun?: {
      jobInstanceId: string;
      status: string;
      startedAt: string;
      startTimeUtc?: string;
      endTimeUtc?: string;
    };
    verification?: MovementVerificationRecord;
  } | null;
  /** Task #500 — landing-freshness assessment (already export-safe: built
   * from timestamps and counts only, sentences single-sourced in
   * @shared/movementFreshness). null = not assessed (no completed run). */
  freshness?: MovementFreshnessAssessment | null;
  auditRefs: MovementEvidenceAuditRef[];
}

export interface MovementEvidencePackInput {
  generatedAt: string;
  generatedBy: string | null;
  /** null = whole estate; a pattern = one mapping's pack. */
  scopePattern: string | null;
  policy: MovementPhiPolicy;
  config: { workspaceId?: string; enabled?: boolean } | null;
  /** How many audit rows the reference scan covered (honesty bound). */
  auditRowsScanned: number;
  auditScanCap: number;
  mappings: MovementEvidenceMappingInput[];
}

export interface MovementEvidenceMapping {
  mappingId: string;
  filenamePattern: string;
  kindLabel: string;
  supportStatus: string;
  supportNote?: string;
  landingTable: string | null;
  gate: MovementPhiGateInfo | null;
  freshness: MovementFreshnessAssessment | null;
  item: MovementEvidenceItemFacts | null;
  auditRefs: MovementEvidenceAuditRef[];
}

export interface MovementEvidencePack {
  title: string;
  generatedAt: string;
  generatedBy: string | null;
  scopeNote: string;
  policyNote: string;
  limitsNote: string;
  configNote: string;
  auditScanNote: string;
  zeroMovementNote: string | null;
  totals: {
    mappings: number;
    flagged: number;
    acknowledgedCurrent: number;
    itemsCreated: number;
    runsRecorded: number;
    completedRuns: number;
    /** Landings whose freshness verdict is "stale" (hard evidence only). */
    staleLandings: number;
  };
  mappings: MovementEvidenceMapping[];
}

/** The one sanitized sentence a Failed run carries in the pack. */
export const MOVEMENT_EVIDENCE_FAILURE_NOTE =
  "Microsoft reported this run as Failed. The provider's error text is available to administrators on the Data Movement page and is excluded from this pack.";

export const MOVEMENT_EVIDENCE_ZERO_NOTE =
  "Nothing has moved via VizShift: no Copy job run has been recorded for the mappings in this pack. This document records that state honestly — it is a statement of fact, not an error.";

// ─── Builder (pure) ─────────────────────────────────────────────────────

function durationText(startUtc?: string, endUtc?: string): string | null {
  if (!startUtc || !endUtc) return null;
  const start = Date.parse(startUtc);
  const end = Date.parse(endUtc);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const ms = end - start;
  if (ms < 1000) return "under 1s";
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

export function buildMovementEvidencePack(
  input: MovementEvidencePackInput,
): MovementEvidencePack {
  const mappings: MovementEvidenceMapping[] = input.mappings.map((m) => {
    let item: MovementEvidenceItemFacts | null = null;
    if (m.item) {
      const run = m.item.lastRun ?? null;
      item = {
        itemId: m.item.itemId,
        displayName: m.item.displayName,
        createdAt: m.item.createdAt,
        sourceBinding: m.item.sourceBinding,
        adopted: m.item.adopted === true,
        phiAtAction: m.item.phi ?? null,
        lastRun: run
          ? {
              jobInstanceId: run.jobInstanceId,
              status: run.status,
              startedAt: run.startedAt,
              ...(run.startTimeUtc ? { startTimeUtc: run.startTimeUtc } : {}),
              ...(run.endTimeUtc ? { endTimeUtc: run.endTimeUtc } : {}),
              durationText: durationText(run.startTimeUtc, run.endTimeUtc),
              failureNote: run.status === "Failed" ? MOVEMENT_EVIDENCE_FAILURE_NOTE : null,
            }
          : null,
        verification: m.item.verification
          ? verificationForExport(m.item.verification)
          : null,
      };
    }
    return {
      mappingId: m.mappingId,
      filenamePattern: m.filenamePattern,
      kindLabel: m.kindLabel,
      supportStatus: m.supportStatus,
      ...(m.supportNote ? { supportNote: m.supportNote } : {}),
      landingTable: m.landingTable,
      gate: m.gate,
      freshness: m.freshness ?? null,
      item,
      auditRefs: m.auditRefs,
    };
  });

  const totals = {
    mappings: mappings.length,
    flagged: mappings.filter((m) => m.gate?.classification.status === "flagged").length,
    acknowledgedCurrent: mappings.filter((m) => m.gate?.acknowledgment?.current === true)
      .length,
    itemsCreated: mappings.filter((m) => m.item !== null).length,
    runsRecorded: mappings.filter((m) => m.item?.lastRun != null).length,
    completedRuns: mappings.filter((m) => m.item?.lastRun?.status === "Completed").length,
    staleLandings: mappings.filter((m) => m.freshness?.verdict === "stale").length,
  };

  return {
    title: "VizShift data-movement compliance evidence pack",
    generatedAt: input.generatedAt,
    generatedBy: input.generatedBy,
    scopeNote: input.scopePattern
      ? `Scope: one mapping — ${input.scopePattern}.`
      : `Scope: the entire QVD source registry (${mappings.length} mapping${mappings.length === 1 ? "" : "s"}).`,
    policyNote: `Movement policy when this pack was generated: ${MOVEMENT_PHI_MODE_LABELS[input.policy.mode]}; acknowledgments require the ${input.policy.ackMinRole} role or higher. PHI detector definitions are shared with the outbound-AI governance policy.`,
    limitsNote: MOVEMENT_PHI_LIMITS_NOTE,
    configNote: input.config?.workspaceId
      ? `Live movement is ${input.config.enabled ? "enabled" : "disabled"} against Fabric workspace ${input.config.workspaceId}.`
      : "Live movement has never been configured — no Fabric workspace is set.",
    auditScanNote: `Audit references were collected from the most recent ${input.auditRowsScanned} registry-change audit rows (scan bound: ${input.auditScanCap}). Older events exist on the tamper-evident audit chain but are not re-listed here.`,
    zeroMovementNote: totals.runsRecorded === 0 ? MOVEMENT_EVIDENCE_ZERO_NOTE : null,
    totals,
    mappings,
  };
}

// ─── CSV renderer ───────────────────────────────────────────────────────

function triggersSummary(gate: MovementPhiGateInfo | null): string {
  if (!gate || gate.classification.triggers.length === 0) return "";
  return gate.classification.triggers
    .map((t) => `${MOVEMENT_PHI_SURFACE_LABELS[t.surface]}: ${t.classLabel} ×${t.count}`)
    .join("; ");
}

export function renderMovementEvidenceCsv(pack: MovementEvidencePack): string {
  const rows: string[] = [];
  rows.push(`${csvField(pack.title)}`);
  rows.push(`Generated at,${csvField(pack.generatedAt)}`);
  rows.push(`Generated by,${csvField(pack.generatedBy ?? "(anonymous session)")}`);
  rows.push(`Scope,${csvField(pack.scopeNote)}`);
  rows.push(`Policy,${csvField(pack.policyNote)}`);
  rows.push(`PHI check limits,${csvField(pack.limitsNote)}`);
  rows.push(`Configuration,${csvField(pack.configNote)}`);
  rows.push(`Audit scan,${csvField(pack.auditScanNote)}`);
  if (pack.zeroMovementNote) rows.push(`Movement,${csvField(pack.zeroMovementNote)}`);
  rows.push("");

  rows.push(
    [
      "mapping_id",
      "filename_pattern",
      "source_kind",
      "movement_support",
      "landing_table",
      "phi_status",
      "phi_findings",
      "phi_signature",
      "phi_gate",
      "phi_surfaces_not_examined",
      "acknowledged_by",
      "acknowledged_at",
      "acknowledgment_current",
      "acknowledgment_note",
      "copy_job_item_id",
      "item_created_at",
      "source_binding",
      "last_run_instance_id",
      "last_run_status",
      "last_run_started_at",
      "run_start_utc",
      "run_end_utc",
      "run_duration",
      "run_failure_note",
      "verification_verdict",
      "verification_note",
      "landing_freshness",
      "freshness_note",
      "audit_reference_count",
    ].join(","),
  );
  pack.mappings.forEach((m) => {
    const g = m.gate;
    const ack = g?.acknowledgment ?? null;
    const run = m.item?.lastRun ?? null;
    rows.push(
      [
        m.mappingId,
        m.filenamePattern,
        m.kindLabel,
        m.supportStatus,
        m.landingTable ?? "",
        g ? g.classification.status : "",
        triggersSummary(g),
        g ? g.classification.signature.slice(0, 16) : "",
        g ? g.gate : "",
        g
          ? g.classification.surfaces
              .filter((s) => !s.examined)
              .map((s) => `${s.surfaceLabel} — ${s.note ?? "not examined"}`)
              .join("; ")
          : "",
        ack?.acknowledgedBy ?? "",
        ack?.acknowledgedAt ?? "",
        ack ? String(ack.current) : "",
        ack?.note ?? "",
        m.item?.itemId ?? "",
        m.item?.createdAt ?? "",
        m.item?.sourceBinding ?? "",
        run?.jobInstanceId ?? "",
        run?.status ?? "",
        run?.startedAt ?? "",
        run?.startTimeUtc ?? "",
        run?.endTimeUtc ?? "",
        run?.durationText ?? (run ? "—" : ""),
        run?.failureNote ?? "",
        m.item?.verification?.verdict ?? "",
        m.item?.verification?.note ?? "",
        m.freshness?.verdict ?? "",
        m.freshness?.note ?? "",
        String(m.auditRefs.length),
      ]
        .map(csvField)
        .join(","),
    );
  });

  rows.push("");
  rows.push("audit_references");
  rows.push(
    ["filename_pattern", "audit_row_id", "operation", "recorded_at", "recorded_by", "row_hash_prefix"].join(","),
  );
  pack.mappings.forEach((m) => {
    m.auditRefs.forEach((ref) => {
      rows.push(
        [
          m.filenamePattern,
          ref.auditId,
          ref.op,
          ref.at,
          ref.username ?? "(anonymous session)",
          ref.rowHashPrefix,
        ]
          .map(csvField)
          .join(","),
      );
    });
  });
  return rows.join("\n") + "\n";
}

// ─── PDF renderer (multi-page) ──────────────────────────────────────────

const PDF_LINES_PER_PAGE = 60;
const PDF_WRAP_WIDTH = 96;

function wrapText(text: string, width: number, indent = ""): string[] {
  const out: string[] = [];
  text.split("\n").forEach((para) => {
    let line = "";
    para.split(/\s+/).forEach((word) => {
      if (word.length === 0) return;
      const candidate = line.length === 0 ? indent + word : `${line} ${word}`;
      if (candidate.length > width && line.length > 0) {
        out.push(line);
        line = indent + word;
      } else {
        line = candidate;
      }
    });
    out.push(line.length > 0 ? line : "");
  });
  return out;
}

function escapePdfText(s: string): string {
  // Helvetica WinAnsi: keep it ASCII-safe — em dashes and multiplication
  // signs from shared labels render as '-' / 'x' rather than mojibake.
  return s
    .replace(/\u2014/g, "-")
    .replace(/\u00d7/g, "x")
    .replace(/\u2260/g, "!=")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function packLines(pack: MovementEvidencePack): string[] {
  const lines: string[] = [];
  const push = (s = "") => lines.push(s);
  const pushWrapped = (s: string, indent = "") =>
    wrapText(s, PDF_WRAP_WIDTH, indent).forEach((l) => push(l));

  push(pack.title);
  push("=".repeat(Math.min(pack.title.length, PDF_WRAP_WIDTH)));
  push(`Generated at: ${pack.generatedAt}`);
  push(`Generated by: ${pack.generatedBy ?? "(anonymous session)"}`);
  pushWrapped(pack.scopeNote);
  push();
  pushWrapped(pack.policyNote);
  pushWrapped(`PHI check limits: ${pack.limitsNote}`);
  pushWrapped(pack.configNote);
  pushWrapped(pack.auditScanNote);
  push();
  // The stale-landing clause appears ONLY when at least one mapping was
  // actually assessed — "0 with stale-source evidence" on a pack where
  // freshness was never assessed would imply a check that never ran.
  const anyFreshnessAssessed = pack.mappings.some((m) => m.freshness);
  push(
    `Totals: ${pack.totals.mappings} mappings; ${pack.totals.flagged} flagged by the PHI check; ` +
      `${pack.totals.acknowledgedCurrent} with a current acknowledgment; ${pack.totals.itemsCreated} Copy job items; ` +
      `${pack.totals.runsRecorded} runs recorded; ${pack.totals.completedRuns} completed` +
      (anyFreshnessAssessed
        ? `; ${pack.totals.staleLandings} landing${pack.totals.staleLandings === 1 ? "" : "s"} with stale-source evidence.`
        : "."),
  );
  if (pack.zeroMovementNote) {
    push();
    pushWrapped(pack.zeroMovementNote);
  }

  pack.mappings.forEach((m) => {
    push();
    push("-".repeat(PDF_WRAP_WIDTH));
    push(`Mapping: ${m.filenamePattern}  (${m.kindLabel})`);
    push(`Registry id: ${m.mappingId}`);
    push(
      `Movement support: ${m.supportStatus}${m.supportNote ? ` — ${m.supportNote}` : ""}`,
    );
    push(`Suggested landing table: ${m.landingTable ?? "(none derived)"}`);
    if (m.gate) {
      push(`PHI check: ${m.gate.classification.status.toUpperCase()} — gate: ${m.gate.gate}`);
      m.gate.classification.surfaces.forEach((s) => {
        if (s.examined) {
          push(`  Surface examined: ${s.surfaceLabel}`);
        } else {
          pushWrapped(`  Surface NOT examined: ${s.surfaceLabel} — ${s.note ?? ""}`, "    ");
        }
      });
      m.gate.classification.triggers.forEach((t) => {
        push(`  Finding: ${MOVEMENT_PHI_SURFACE_LABELS[t.surface]} — ${t.classLabel} x${t.count}`);
      });
      push(`  Findings signature: ${m.gate.classification.signature.slice(0, 16)}`);
      if (m.gate.acknowledgment) {
        const a = m.gate.acknowledgment;
        pushWrapped(
          `  Acknowledgment: by ${a.acknowledgedBy ?? "(anonymous session)"} at ${a.acknowledgedAt} — ${a.current ? "covers the current findings" : "STALE (the findings changed afterwards)"}${a.note ? ` — note: ${a.note}` : ""}`,
          "    ",
        );
      } else if (m.gate.classification.status === "flagged") {
        push("  Acknowledgment: none recorded");
      }
      if (m.gate.classification.status === "error") {
        pushWrapped(`  Check error: ${m.gate.classification.error ?? "unknown"}`, "    ");
      }
    } else {
      push("PHI check: not evaluated for this pack");
    }
    if (m.item) {
      push(`Copy job item: ${m.item.itemId}${m.item.adopted ? " (adopted by name)" : ""}`);
      push(`  Created at: ${m.item.createdAt}; source binding: ${m.item.sourceBinding}`);
      if (m.item.phiAtAction) {
        const f = m.item.phiAtAction;
        pushWrapped(
          `  PHI facts frozen at the last gated action: ${f.status}${f.triggers.length > 0 ? ` (${f.triggers.length} finding${f.triggers.length === 1 ? "" : "s"})` : ""}, evaluated ${f.evaluatedAt}, policy mode ${f.mode}${f.acknowledgedBy ? `, acknowledged by ${f.acknowledgedBy}` : ""}`,
          "    ",
        );
      }
      if (m.item.lastRun) {
        const r = m.item.lastRun;
        push(`  Last run: ${r.jobInstanceId}`);
        push(`    Status (Microsoft-reported): ${r.status}; requested at ${r.startedAt}`);
        push(
          `    Run window: ${r.startTimeUtc ?? "—"} to ${r.endTimeUtc ?? "—"}; duration: ${r.durationText ?? "—"}`,
        );
        if (r.failureNote) pushWrapped(`    ${r.failureNote}`, "      ");
      } else {
        push("  Runs: none recorded — nothing has moved for this mapping via VizShift.");
      }
      if (m.item.verification) {
        pushWrapped(
          `  Arrival verification: ${m.item.verification.verdict} — ${m.item.verification.note}`,
          "    ",
        );
      }
      if (m.freshness) {
        pushWrapped(`  Landing freshness: ${m.freshness.note}`, "    ");
      }
    } else {
      push("Copy job item: none — this mapping has not been set up for live movement.");
    }
    if (m.auditRefs.length > 0) {
      push(`  Audit chain references (${m.auditRefs.length}):`);
      m.auditRefs.slice(0, 8).forEach((ref) => {
        push(
          `    ${ref.at}  ${ref.op}  by ${ref.username ?? "(anonymous session)"}  row ${ref.auditId} hash ${ref.rowHashPrefix}`,
        );
      });
      if (m.auditRefs.length > 8) {
        push(`    …and ${m.auditRefs.length - 8} more (listed in the CSV format of this pack)`);
      }
    } else {
      push("  Audit chain references: none within the scan bound.");
    }
  });

  push();
  push("-".repeat(PDF_WRAP_WIDTH));
  pushWrapped(
    "Integrity: every referenced audit row carries a hash chained to its predecessor; use the audit verification tooling to confirm the chain. Run and verification facts are Microsoft-reported or measured by VizShift as labeled — this pack never infers movement that was not observed.",
  );
  return lines;
}

/**
 * Multi-page hand-rolled PDF 1.4 (chargeback-report lineage, extended to
 * N pages). Object layout: 1 Catalog, 2 Pages, 3 Font, then per page i:
 * object 4+2i = Page, object 5+2i = Contents.
 */
export function renderMovementEvidencePdf(pack: MovementEvidencePack): Buffer {
  const allLines = packLines(pack).map(escapePdfText);
  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += PDF_LINES_PER_PAGE) {
    pages.push(allLines.slice(i, i + PDF_LINES_PER_PAGE));
  }
  if (pages.length === 0) pages.push([""]);

  const pageObjNums = pages.map((_, i) => 4 + 2 * i);
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((pageLines, i) => {
    const stream =
      "BT\n/F1 9 Tf\n11 TL\n40 800 Td\n" +
      pageLines.map((t) => `(${t}) Tj T*`).join("\n") +
      `\nET\nBT\n/F1 8 Tf\n40 24 Td\n(Page ${i + 1} of ${pages.length} - generated ${escapePdfText(pack.generatedAt)}) Tj\nET`;
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] " +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${4 + 2 * i + 1} 0 R >>`,
    );
    objects.push(
      `<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`,
    );
  });

  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(out, "binary"));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(out, "binary");
  out += `xref\n0 ${objects.length + 1}\n`;
  out += "0000000000 65535 f \n";
  for (const off of offsets) {
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "binary");
}
