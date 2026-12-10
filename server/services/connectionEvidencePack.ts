/**
 * Connection-readiness evidence pack (Task #399).
 *
 * Turns the last persisted connection sweep into a meeting-grade artifact:
 * a structured model, a machine-readable CSV (one row per connection), and
 * a printable PDF. The pack exists so a migration lead can answer "are the
 * data connections actually ready, and what does the gateway admin still
 * have to install?" with evidence instead of assertions.
 *
 * Honesty contract:
 *   - Every per-connection state comes verbatim from the sweep's tri-state
 *     (verified / unverified / failed) — nothing is upgraded for export.
 *   - The gateway checklist is DERIVED from the kinds actually present in
 *     the registry, with wording pulled from the shared deployment
 *     manifest's doc-verified KIND_INFO — one wording source, no drift.
 *   - The pack always states what "verified" does and does not prove.
 */
import { jsPDF } from "jspdf";
import { kindDeploymentInfo } from "@shared/deploymentManifest";
import type {
  ConnectionSweepRow,
  ConnectionSweepSummary,
} from "./connectionReadinessStore";
import { sweepAgeDays } from "./connectionReadinessStore";
import { csvField } from "@shared/csv";

// ── Model ─────────────────────────────────────────────────────────────

export interface EvidenceGatewaySection {
  heading: string;
  items: string[];
}

export interface ConnectionEvidenceModel {
  title: string;
  generatedAt: string;
  generatedBy: string | null;
  sweptAt: string;
  trigger: string;
  runBy: string | null;
  /** Whole days since the sweep; null when unparseable. */
  sweepAgeDays: number | null;
  rollup: {
    total: number;
    verified: number;
    unverified: number;
    failed: number;
    headline: string;
  };
  /** Failed first, then unverified, then verified; stable by pattern within a state. */
  rows: ConnectionSweepRow[];
  gatewaySections: EvidenceGatewaySection[];
  honestyNote: string;
}

const STATE_ORDER: Record<ConnectionSweepRow["state"], number> = {
  failed: 0,
  unverified: 1,
  verified: 2,
};

const ON_PREM_DB_KINDS = ["sql_server", "postgres", "mysql", "oracle", "odbc"] as const;
const FILE_KINDS = ["parquet", "csv"] as const;

export const EVIDENCE_HONESTY_NOTE =
  'How to read the states: "Signed in" means this app authenticated against the upstream with the stored read-only probe credential and confirmed the target exists — it is the only green state. "Reachable only" means something answered but sign-in was NOT verified: either only a network connection succeeded, or a file path was readable from the app server\'s filesystem view (the gateway machine may see shares differently). "Failed" means unreachable, target missing, or the probe errored. "Not supported" means the kind cannot be probed from this build (e.g. ODBC without its driver). Power BI refresh always uses the credentials configured in the Power BI service or on the gateway — never this app\'s probe credentials.';

function kindLine(kind: string): string | null {
  const info = kindDeploymentInfo(kind);
  if (!info) return null;
  return `${info.label} — ${info.auth}.`;
}

/** Distinct kinds present in the sweep, in first-appearance order. */
function kindsPresent(rows: ConnectionSweepRow[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    if (!seen.has(r.upstreamKind)) {
      seen.add(r.upstreamKind);
      out.push(r.upstreamKind);
    }
  }
  return out;
}

/**
 * Gateway-prerequisites checklist derived from the kinds actually present.
 * Wording for per-kind driver prerequisites comes from the shared
 * deployment manifest (doc-verified against learn.microsoft.com).
 */
export function buildGatewaySections(rows: ConnectionSweepRow[]): EvidenceGatewaySection[] {
  const kinds = kindsPresent(rows);
  const sections: EvidenceGatewaySection[] = [];

  const dbKinds = ON_PREM_DB_KINDS.filter((k) => kinds.includes(k));
  if (dbKinds.length > 0) {
    const items: string[] = [
      "An on-premises data gateway (standard mode) is required to refresh these sources after publish.",
    ];
    for (const k of dbKinds) {
      const line = kindLine(k);
      if (line) items.push(line);
    }
    items.push(
      "Gateway data-source server/database strings must match the queries exactly as written — matching is case-insensitive but format-sensitive (FQDN vs IP vs SERVER\\INSTANCE, and any port suffix, must match).",
    );
    sections.push({ heading: "On-premises data gateway — required", items });
  }

  const fileKinds = FILE_KINDS.filter((k) => kinds.includes(k));
  if (fileKinds.length > 0) {
    sections.push({
      heading: "File sources (gateway File connections)",
      items: [
        "Refresh reads files as the Windows account SAVED on the gateway's File connection — not the gateway service account. Grant that account read access to each path.",
        "Use UNC paths (\\\\server\\share\\…) — mapped drive letters are not visible to the gateway service.",
        'A file source shown "Reachable only" means the file was readable from this app server only — the gateway machine\'s view is a different filesystem, so re-confirm access from the gateway itself.',
      ],
    });
  }

  if (kinds.includes("fabric_warehouse")) {
    sections.push({
      heading: "Microsoft Fabric Warehouse — no gateway",
      items: [
        "Cloud endpoint — refresh signs in with Microsoft Entra ID; no gateway is involved.",
        "Grant the refreshing identity (user or service principal) access to the warehouse in the Fabric workspace before cutover.",
      ],
    });
  }

  if (sections.length === 0) {
    sections.push({
      heading: "Gateway",
      items: [
        rows.length === 0
          ? "No connections are registered — nothing to configure yet."
          : "No on-premises sources in the registry — no data gateway is required.",
      ],
    });
  }

  return sections;
}

export function buildConnectionEvidenceModel(
  sweep: ConnectionSweepSummary,
  opts: { generatedAt?: string; generatedBy?: string | null } = {},
): ConnectionEvidenceModel {
  const rows = [...sweep.rows].sort(
    (a, b) =>
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      a.filenamePattern.localeCompare(b.filenamePattern),
  );
  const { total, verified, unverified, failed } = sweep.totals;
  const headline =
    total === 0
      ? "No connections registered"
      : `${verified} of ${total} connections signed in · ${unverified} reachable only or not supported · ${failed} failed`;
  return {
    title: "Data Connection Readiness — Evidence Pack",
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    generatedBy: opts.generatedBy ?? null,
    sweptAt: sweep.sweptAt,
    trigger: sweep.trigger,
    runBy: sweep.runBy,
    sweepAgeDays: sweepAgeDays(sweep.sweptAt),
    rollup: { total, verified, unverified, failed, headline },
    rows,
    gatewaySections: buildGatewaySections(sweep.rows),
    honestyNote: EVIDENCE_HONESTY_NOTE,
  };
}

// ── CSV ───────────────────────────────────────────────────────────────

export function renderConnectionEvidenceCsv(model: ConnectionEvidenceModel): string {
  const header = [
    "filename_pattern",
    "upstream_kind",
    "endpoint",
    "target",
    "state",
    "state_label",
    "probe_status",
    "detail",
    "duration_ms",
    "swept_at",
  ];
  const lines = [header.join(",")];
  for (const r of model.rows) {
    lines.push(
      [
        csvField(r.filenamePattern),
        csvField(r.upstreamKind),
        csvField(r.endpoint),
        csvField(r.target),
        csvField(r.state),
        csvField(r.stateLabel),
        csvField(r.status),
        csvField(r.message),
        csvField(r.durationMs),
        csvField(model.sweptAt),
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// ── PDF ───────────────────────────────────────────────────────────────

const PAGE_MARGIN = 54; // 0.75in
const LINE_GAP = 4;

export function renderConnectionEvidencePdf(model: ConnectionEvidenceModel): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const usable = pageWidth - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const ensureRoom = (needed: number) => {
    if (y + needed > pageHeight - PAGE_MARGIN) {
      doc.addPage();
      y = PAGE_MARGIN;
    }
  };

  const addWrapped = (
    text: string,
    o: { size?: number; bold?: boolean; indent?: number; gapAfter?: number } = {},
  ) => {
    const size = o.size ?? 10;
    const indent = o.indent ?? 0;
    doc.setFontSize(size);
    doc.setFont("helvetica", o.bold ? "bold" : "normal");
    const lines: string[] = doc.splitTextToSize(text, usable - indent);
    for (const line of lines) {
      ensureRoom(size + LINE_GAP);
      doc.text(line, PAGE_MARGIN + indent, y);
      y += size + LINE_GAP;
    }
    y += o.gapAfter ?? 0;
  };

  // Header
  addWrapped(model.title, { size: 16, bold: true, gapAfter: 2 });
  addWrapped(
    `Generated ${model.generatedAt}${model.generatedBy ? ` by ${model.generatedBy}` : ""}`,
    { size: 9, gapAfter: 0 },
  );
  addWrapped(
    `Sweep ran ${model.sweptAt} (${model.trigger}${model.runBy ? ` by ${model.runBy}` : ""})${
      model.sweepAgeDays !== null && model.sweepAgeDays >= 1
        ? ` — ${model.sweepAgeDays} day(s) ago`
        : ""
    }`,
    { size: 9, gapAfter: 10 },
  );

  // Rollup
  addWrapped("Summary", { size: 12, bold: true, gapAfter: 2 });
  addWrapped(model.rollup.headline, { size: 10, gapAfter: 10 });

  // Connections
  addWrapped(`Connections (${model.rows.length})`, { size: 12, bold: true, gapAfter: 4 });
  if (model.rows.length === 0) {
    addWrapped("No connections are registered in the QVD Source Registry.", {
      size: 10,
      gapAfter: 10,
    });
  }
  for (const r of model.rows) {
    ensureRoom(40);
    const marker = r.state === "verified" ? "[OK]" : r.state === "unverified" ? "[?]" : "[X]";
    addWrapped(`${marker} ${r.filenamePattern} — ${r.stateLabel}`, {
      size: 10,
      bold: true,
    });
    addWrapped(
      `${r.upstreamKind} · ${r.endpoint}${r.target ? ` · ${r.target}` : ""}`,
      { size: 9, indent: 18 },
    );
    addWrapped(r.message, { size: 9, indent: 18, gapAfter: 6 });
  }
  y += 6;

  // Gateway checklist
  addWrapped("Gateway prerequisites checklist", { size: 12, bold: true, gapAfter: 4 });
  for (const section of model.gatewaySections) {
    addWrapped(section.heading, { size: 10, bold: true, gapAfter: 2 });
    for (const item of section.items) {
      addWrapped(`• ${item}`, { size: 9, indent: 12 });
    }
    y += 6;
  }

  // Honesty note
  ensureRoom(60);
  addWrapped("What these states prove", { size: 12, bold: true, gapAfter: 2 });
  addWrapped(model.honestyNote, { size: 9 });

  // Page numbers
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - PAGE_MARGIN, pageHeight - 30, {
      align: "right",
    });
  }

  return Buffer.from(doc.output("arraybuffer"));
}
