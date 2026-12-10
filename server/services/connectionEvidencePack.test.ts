/**
 * Evidence-pack builder (Task #399).
 *
 * Focus: the gateway checklist derives from the kinds actually present
 * (doc-verified wording from the shared deployment manifest), states are
 * exported verbatim (no upgrades), CSV escaping is RFC4180-correct, and
 * the PDF renderer emits a real PDF byte stream.
 */
import { describe, it, expect } from "vitest";
import {
  buildConnectionEvidenceModel,
  buildGatewaySections,
  renderConnectionEvidenceCsv,
  renderConnectionEvidencePdf,
  EVIDENCE_HONESTY_NOTE,
} from "./connectionEvidencePack";
import { buildSweepSummary } from "./connectionReadinessStore";
import type {
  ConnectionSweepRow,
  ConnectionSweepSummary,
} from "./connectionReadinessStore";

function row(over: Partial<ConnectionSweepRow>): ConnectionSweepRow {
  return {
    registryId: over.registryId ?? "id-1",
    filenamePattern: over.filenamePattern ?? "Sales_*.qvd",
    upstreamKind: over.upstreamKind ?? "sql_server",
    endpoint: over.endpoint ?? "db01,1433",
    target: over.target ?? "dw.dbo.Sales",
    state: over.state ?? "verified",
    stateLabel: over.stateLabel ?? "Sign-in verified",
    status: over.status ?? "ok",
    verification: over.verification ?? "signed_in",
    message: over.message ?? "db01:1433 dw.dbo.Sales verified",
    durationMs: over.durationMs ?? 40,
  };
}

function sweep(rows: ConnectionSweepRow[]): ConnectionSweepSummary {
  const totals = { total: rows.length, verified: 0, unverified: 0, failed: 0 };
  for (const r of rows) totals[r.state]++;
  return { sweptAt: "2026-08-20T12:00:00.000Z", trigger: "manual", runBy: "admin", totals, rows };
}

describe("buildGatewaySections", () => {
  it("derives on-prem gateway, file, and fabric sections from kinds present", () => {
    const rows = [
      row({ registryId: "1", upstreamKind: "mysql" }),
      row({ registryId: "2", upstreamKind: "csv", verification: "file_accessible" }),
      row({ registryId: "3", upstreamKind: "fabric_warehouse" }),
    ];
    const sections = buildGatewaySections(rows);
    const headings = sections.map((s) => s.heading);
    expect(headings).toHaveLength(3);
    expect(headings[0]).toContain("On-premises data gateway");
    expect(headings[1]).toContain("File sources");
    expect(headings[2]).toContain("Fabric");

    const dbItems = sections[0].items.join("\n");
    expect(dbItems).toContain("Connector/NET"); // MySQL driver fact from shared manifest
    expect(dbItems).toContain("format-sensitive");

    const fileItems = sections[1].items.join("\n");
    expect(fileItems).toContain("Windows account SAVED");
    expect(fileItems).toContain("UNC");
    // Task #413: the pack speaks the five-word vocabulary — the retired
    // "File accessible" state name must never resurface as a current state.
    expect(fileItems).not.toContain("File accessible");
    expect(fileItems).toContain("Reachable only");

    const fabricItems = sections[2].items.join("\n");
    expect(fabricItems).toContain("Entra");
  });

  it("fabric-only registries get NO gateway-required section", () => {
    const sections = buildGatewaySections([row({ upstreamKind: "fabric_warehouse" })]);
    expect(sections.some((s) => s.heading.includes("On-premises"))).toBe(false);
    expect(sections.some((s) => s.heading.includes("Fabric"))).toBe(true);
  });

  it("empty registry gets an explicit nothing-to-configure section", () => {
    const sections = buildGatewaySections([]);
    expect(sections).toHaveLength(1);
    expect(sections[0].items[0]).toContain("No connections are registered");
  });
});

describe("buildConnectionEvidenceModel", () => {
  it("orders rows failed → unverified → verified and keeps states verbatim", () => {
    const model = buildConnectionEvidenceModel(
      sweep([
        row({ registryId: "v", state: "verified" }),
        row({ registryId: "u", state: "unverified", stateLabel: "Reachable — sign-in not verified" }),
        row({ registryId: "f", state: "failed", stateLabel: "Unreachable", status: "unreachable" }),
      ]),
      { generatedAt: "2026-08-20T13:00:00.000Z", generatedBy: "admin" },
    );
    expect(model.rows.map((r) => r.registryId)).toEqual(["f", "u", "v"]);
    expect(model.rollup.headline).toBe(
      "1 of 3 connections signed in · 1 reachable only or not supported · 1 failed",
    );
    expect(model.honestyNote).toBe(EVIDENCE_HONESTY_NOTE);
    expect(model.honestyNote).toContain("never this app's probe credentials");
  });

  it("empty sweep gets an honest headline", () => {
    const model = buildConnectionEvidenceModel(sweep([]));
    expect(model.rollup.headline).toBe("No connections registered");
  });
});

describe("renderConnectionEvidenceCsv", () => {
  it("emits header + one CRLF row per connection with RFC4180 escaping", () => {
    const model = buildConnectionEvidenceModel(
      sweep([
        row({
          registryId: "x",
          filenamePattern: 'Sales,"Daily"_*.qvd',
          message: "line1\nline2",
        }),
      ]),
    );
    const csv = renderConnectionEvidenceCsv(model);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "filename_pattern,upstream_kind,endpoint,target,state,state_label,probe_status,detail,duration_ms,swept_at",
    );
    expect(lines[1]).toContain('"Sales,""Daily""_*.qvd"');
    expect(lines[1]).toContain('"line1\nline2"');
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("export boundary — raw driver text never reaches CSV/PDF", () => {
  it("adversarial probe messages are absent from the full pipeline output", () => {
    const summary = buildSweepSummary({
      checkedAt: "2026-08-20T12:00:00.000Z",
      trigger: "manual",
      runBy: "admin",
      entries: [
        {
          id: "a",
          filenamePattern: "Sales_*.qvd",
          upstreamKind: "sql_server",
          upstreamConfig: { server: "db01,1433", database: "dw", schema: "dbo", table: "Sales" },
        },
        {
          id: "b",
          filenamePattern: "Ref_*.qvd",
          upstreamKind: "postgres",
          upstreamConfig: { server: "pg01", database: "dw", table: "ref" },
        },
      ],
      results: [
        {
          id: "a",
          status: "unreachable",
          message: 'ELOGIN: Login failed for user "svc_probe_user" (password: hunter2-like)',
          durationMs: 20,
          verification: "none",
        },
        {
          id: "b",
          status: "unreachable",
          message: 'FATAL: 28P01 password authentication failed for user "reporting_ro"',
          durationMs: 25,
          verification: "none",
        },
      ],
    });
    const model = buildConnectionEvidenceModel(summary);
    const csv = renderConnectionEvidenceCsv(model);
    const pdfText = renderConnectionEvidencePdf(model).toString("latin1");
    for (const leaked of ["svc_probe_user", "hunter2", "reporting_ro", "ELOGIN", "28P01"]) {
      expect(csv).not.toContain(leaked);
      expect(pdfText).not.toContain(leaked);
    }
    expect(csv).toContain("authentication failure");
  });
});

describe("renderConnectionEvidencePdf", () => {
  it("produces a real PDF buffer with content", () => {
    const model = buildConnectionEvidenceModel(
      sweep([
        row({ registryId: "1" }),
        row({ registryId: "2", upstreamKind: "csv", state: "failed", stateLabel: "Target missing" }),
      ]),
    );
    const pdf = renderConnectionEvidencePdf(model);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
