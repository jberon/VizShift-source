/**
 * Chargeback report rendering — Task #136.
 *
 * Two output formats per (org, period):
 *
 *   - CSV: one header row + one row per metering kind with usage,
 *     unit price, and computed amount. Trailing TOTAL row.
 *
 *   - PDF: hand-rolled minimal PDF 1.4 with a single page using the
 *     Helvetica core font. We avoid pdfkit / puppeteer to keep the
 *     dependency tree closed (no new deps allowed in this task).
 *     The PDF is plain text, A4 portrait, monospaced layout — fine
 *     for finance archival. Operators wanting branded PDFs can
 *     post-process via a downstream renderer.
 *
 * Pricing is a per-org override layered onto a platform default in
 * `app_settings.metering.unitPrices` (encrypted, JSON). Currency is
 * a single global string (defaults to "USD") — cross-currency is
 * explicitly out of scope per the task spec.
 */
import type { MeteringEventKind } from "@shared/schema.mssql";
import { METERING_EVENT_KINDS, type OrgUsage } from "./metering";
import { csvField } from "@shared/csv";

export interface UnitPrices {
  /** Price per 1,000 input tokens. */
  ai_tokens_in_per_1k: number;
  /** Price per 1,000 output tokens. */
  ai_tokens_out_per_1k: number;
  /** Price per AI request. */
  ai_request: number;
  /** Price per conversion-minute. */
  conversion_minutes: number;
  /** Price per GB written (inflow line, retained for completeness). */
  storage_bytes_written_per_gb: number;
  /**
   * Task #136 (review-fix) — price per GB-month of occupancy. This
   * is the operator-meaningful storage line: chargeback reflects
   * what the org is keeping at rest, not just what they wrote in
   * during the period. Defaults to the AWS S3 standard rate.
   */
  storage_gb_month: number;
  /** Price per sidecar-minute. */
  sidecar_minutes: number;
}

export const DEFAULT_UNIT_PRICES: UnitPrices = {
  ai_tokens_in_per_1k: 0.005,
  ai_tokens_out_per_1k: 0.015,
  ai_request: 0,
  conversion_minutes: 0.10,
  storage_bytes_written_per_gb: 0.023,
  storage_gb_month: 0.023,
  sidecar_minutes: 0.05,
};

export const DEFAULT_CURRENCY = "USD";

export interface ChargebackLine {
  /**
   * Either one of the six metering kinds OR `"storage_gb_months"` for
   * the GB-month occupancy line appended at report time. Distinct id
   * so consumers don't see two `storage_bytes_written` rows with
   * different units.
   */
  kind: MeteringEventKind | "storage_gb_months";
  /** Raw usage as stored in metering_events (tokens / minutes / bytes / count). */
  usage: number;
  /** Human-readable unit (e.g. "1k tokens", "GB", "minute"). */
  unit: string;
  unitPrice: number;
  amount: number;
}

export interface ChargebackReport {
  orgId: string;
  period: string;
  currency: string;
  lines: ChargebackLine[];
  total: number;
  generatedAt: string;
  /**
   * Task #136 (review-fix) — current GB occupancy snapshot at
   * report-generation time. Operators see this on both the admin
   * Metering page and the chargeback PDF.
   */
  currentStorageGb?: number;
}

export function buildChargebackReport(
  orgId: string,
  period: string,
  usage: OrgUsage,
  prices: UnitPrices = DEFAULT_UNIT_PRICES,
  currency: string = DEFAULT_CURRENCY,
  /**
   * Task #136 (review-fix) — current GB occupancy from
   * `getOrgStorageGbMonths`. When provided, an extra
   * `storage_gb_months` line is appended to the report (the
   * `storage_bytes_written` inflow line is kept; both surface in
   * the PDF/CSV so finance can reconcile both signals).
   */
  storageGbMonths?: number,
): ChargebackReport {
  const lines: ChargebackLine[] = METERING_EVENT_KINDS.map((kind) => {
    const raw = usage[kind] ?? 0;
    switch (kind) {
      case "ai_tokens_in":
        return { kind, usage: raw, unit: "1k tokens",
          unitPrice: prices.ai_tokens_in_per_1k,
          amount: (raw / 1000) * prices.ai_tokens_in_per_1k };
      case "ai_tokens_out":
        return { kind, usage: raw, unit: "1k tokens",
          unitPrice: prices.ai_tokens_out_per_1k,
          amount: (raw / 1000) * prices.ai_tokens_out_per_1k };
      case "ai_request":
        return { kind, usage: raw, unit: "request",
          unitPrice: prices.ai_request,
          amount: raw * prices.ai_request };
      case "conversion_minutes":
        return { kind, usage: raw, unit: "minute",
          unitPrice: prices.conversion_minutes,
          amount: raw * prices.conversion_minutes };
      case "storage_bytes_written":
        return { kind, usage: raw, unit: "GB",
          unitPrice: prices.storage_bytes_written_per_gb,
          amount: (raw / 1_073_741_824) * prices.storage_bytes_written_per_gb };
      case "sidecar_minutes":
        return { kind, usage: raw, unit: "minute",
          unitPrice: prices.sidecar_minutes,
          amount: raw * prices.sidecar_minutes };
    }
  });
  // Task #136 (review-fix) — append the GB-month occupancy line.
  // We do this in addition to (not in place of) the inflow line so
  // finance can see both signals.
  if (storageGbMonths !== undefined && storageGbMonths >= 0) {
    // Task #136 (review-fix #2) — distinct kind id so downstream
    // report consumers don't see two `storage_bytes_written` rows
    // with different units. The bytes-inflow line stays as-is; this
    // line carries the GB-month occupancy signal.
    lines.push({
      kind: "storage_gb_months",
      usage: Math.round(storageGbMonths * 100) / 100,
      unit: "GB-month",
      unitPrice: prices.storage_gb_month,
      amount: storageGbMonths * prices.storage_gb_month,
    });
  }
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return {
    orgId,
    period,
    currency,
    lines,
    total,
    generatedAt: new Date().toISOString(),
    ...(storageGbMonths !== undefined ? { currentStorageGb: storageGbMonths } : {}),
  };
}

export function renderChargebackCsv(report: ChargebackReport): string {
  const rows: string[] = [];
  rows.push(["Chargeback report", report.orgId, report.period, report.currency].map(csvField).join(","));
  rows.push(["Generated at", report.generatedAt].map(csvField).join(","));
  rows.push("");
  rows.push("kind,usage,unit,unit_price,amount");
  for (const l of report.lines) {
    rows.push(
      [
        l.kind,
        String(l.usage),
        l.unit,
        l.unitPrice.toFixed(6),
        l.amount.toFixed(4),
      ]
        .map(csvField)
        .join(","),
    );
  }
  rows.push(["TOTAL", "", "", "", report.total.toFixed(4)].map(csvField).join(","));
  return rows.join("\n") + "\n";
}

/**
 * Hand-rolled minimal PDF 1.4. No external library — see file header
 * for rationale. The output is a single A4 portrait page, Helvetica
 * 10pt monospaced layout, suitable for finance archival.
 *
 * Structure:
 *   1 0 obj  Catalog → /Pages 2 0 R
 *   2 0 obj  Pages   → /Kids [3 0 R] /Count 1
 *   3 0 obj  Page    → /Resources /Font /F1 4 0 R, /Contents 5 0 R
 *   4 0 obj  Font    → Helvetica
 *   5 0 obj  Contents (text stream)
 */
export function renderChargebackPdf(report: ChargebackReport): Buffer {
  const lines: string[] = [];
  lines.push(`Chargeback report — ${report.orgId} — ${report.period}`);
  lines.push(`Currency: ${report.currency}`);
  lines.push(`Generated at: ${report.generatedAt}`);
  lines.push("");
  lines.push(pad("kind", 28) + pad("usage", 18) + pad("unit", 12) + pad("price", 14) + pad("amount", 14));
  lines.push("-".repeat(86));
  for (const l of report.lines) {
    lines.push(
      pad(l.kind, 28) +
        pad(String(l.usage), 18) +
        pad(l.unit, 12) +
        pad(l.unitPrice.toFixed(6), 14) +
        pad(l.amount.toFixed(4), 14),
    );
  }
  lines.push("-".repeat(86));
  lines.push(pad("TOTAL", 28 + 18 + 12 + 14) + pad(report.total.toFixed(4), 14));

  const text = lines.map(escapePdfText);
  // Build the content stream: BT, font, leading, position, then a
  // sequence of `(line) Tj T*` to advance one line.
  const stream =
    "BT\n" +
    "/F1 10 Tf\n" +
    "12 TL\n" +
    "50 800 Td\n" +
    text.map((t) => `(${t}) Tj T*`).join("\n") +
    "\nET";

  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  objects.push(
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] " +
      "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
  );
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.push(`<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`);

  // Assemble.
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

function pad(s: string, width: number): string {
  if (s.length >= width) return s.slice(0, width - 1) + " ";
  return s + " ".repeat(width - s.length);
}

function escapePdfText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}
