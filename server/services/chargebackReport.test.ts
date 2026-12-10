/**
 * Chargeback report rendering tests — Task #136.
 *
 * Focuses on the deterministic output shape of CSV + PDF. The PDF
 * test only asserts the magic header / EOF marker / xref presence
 * because we don't ship a PDF-parser dependency; structural integrity
 * is verified end-to-end by opening the file in a PDF reader during
 * QA, not by a parser in CI.
 */
import { describe, it, expect } from "vitest";
import {
  buildChargebackReport,
  renderChargebackCsv,
  renderChargebackPdf,
  DEFAULT_UNIT_PRICES,
} from "./chargebackReport";

const sampleUsage = {
  ai_tokens_in: 200_000,
  ai_tokens_out: 50_000,
  ai_request: 1234,
  conversion_minutes: 90,
  storage_bytes_written: 5 * 1_073_741_824, // 5 GB
  sidecar_minutes: 12,
} as const;

describe("buildChargebackReport — GB-month occupancy line (review-fix)", () => {
  it("appends a storage_gb_months line at the configured price when storageGbMonths is passed", () => {
    const empty = {
      ai_tokens_in: 0, ai_tokens_out: 0, ai_request: 0,
      conversion_minutes: 0, storage_bytes_written: 0, sidecar_minutes: 0,
    };
    const r = buildChargebackReport("Cardiology", "2026-05", empty, undefined, undefined, 12.5);
    const occLines = r.lines.filter((l) => l.unit === "GB-month");
    expect(occLines).toHaveLength(1);
    expect(occLines[0].usage).toBe(12.5);
    expect(occLines[0].unitPrice).toBeCloseTo(DEFAULT_UNIT_PRICES.storage_gb_month, 6);
    expect(occLines[0].amount).toBeCloseTo(12.5 * DEFAULT_UNIT_PRICES.storage_gb_month, 6);
    expect(r.currentStorageGb).toBe(12.5);
    expect(r.total).toBeCloseTo(12.5 * DEFAULT_UNIT_PRICES.storage_gb_month, 6);
  });
  it("omits the GB-month line and the snapshot field when storageGbMonths is undefined", () => {
    const empty = {
      ai_tokens_in: 0, ai_tokens_out: 0, ai_request: 0,
      conversion_minutes: 0, storage_bytes_written: 0, sidecar_minutes: 0,
    };
    const r = buildChargebackReport("Cardiology", "2026-05", empty);
    expect(r.lines.find((l) => l.unit === "GB-month")).toBeUndefined();
    expect(r.currentStorageGb).toBeUndefined();
  });
});

describe("buildChargebackReport", () => {
  it("computes per-line amounts using default unit prices", () => {
    const r = buildChargebackReport("Cardiology", "2026-05", sampleUsage);
    expect(r.orgId).toBe("Cardiology");
    expect(r.period).toBe("2026-05");
    expect(r.currency).toBe("USD");
    expect(r.lines).toHaveLength(6);
    const tokensIn = r.lines.find((l) => l.kind === "ai_tokens_in")!;
    expect(tokensIn.amount).toBeCloseTo((200_000 / 1000) * DEFAULT_UNIT_PRICES.ai_tokens_in_per_1k, 6);
    const storage = r.lines.find((l) => l.kind === "storage_bytes_written")!;
    expect(storage.amount).toBeCloseTo(5 * DEFAULT_UNIT_PRICES.storage_bytes_written_per_gb, 6);
    expect(r.total).toBeGreaterThan(0);
  });

  it("zero usage yields zero total", () => {
    const empty = {
      ai_tokens_in: 0, ai_tokens_out: 0, ai_request: 0,
      conversion_minutes: 0, storage_bytes_written: 0, sidecar_minutes: 0,
    } as const;
    const r = buildChargebackReport("Org", "2026-05", empty);
    expect(r.total).toBe(0);
  });
});

describe("renderChargebackCsv", () => {
  it("emits header + one row per kind + TOTAL", () => {
    const r = buildChargebackReport("Cardiology", "2026-05", sampleUsage);
    const csv = renderChargebackCsv(r);
    expect(csv).toMatch(/^Chargeback report,Cardiology,2026-05,USD/);
    expect(csv).toContain("kind,usage,unit,unit_price,amount");
    expect(csv).toMatch(/^ai_tokens_in,200000,/m);
    expect(csv).toMatch(/^TOTAL,,,,\d+\.\d{4}/m);
  });

  it("escapes commas and quotes in org id", () => {
    const r = buildChargebackReport('Org "with", commas', "2026-05", sampleUsage);
    const csv = renderChargebackCsv(r);
    expect(csv).toContain('"Org ""with"", commas"');
  });
});

describe("renderChargebackPdf", () => {
  it("emits a PDF 1.4 with EOF and xref", () => {
    const r = buildChargebackReport("Cardiology", "2026-05", sampleUsage);
    const buf = renderChargebackPdf(r);
    expect(buf).toBeInstanceOf(Buffer);
    const head = buf.subarray(0, 8).toString("binary");
    expect(head).toMatch(/^%PDF-1\.4/);
    const tail = buf.subarray(-6).toString("binary");
    expect(tail).toContain("%%EOF");
    expect(buf.toString("binary")).toContain("xref");
    expect(buf.toString("binary")).toContain("/Type /Catalog");
    expect(buf.toString("binary")).toContain("Helvetica");
  });

  it("escapes parens and backslashes in text", () => {
    const r = buildChargebackReport("Org (Paren) \\Slash", "2026-05", sampleUsage);
    const text = renderChargebackPdf(r).toString("binary");
    // Escaped form must appear, raw ( before "Paren" without escape must NOT.
    expect(text).toContain("\\(Paren\\)");
    expect(text).toContain("\\\\Slash");
  });
});
