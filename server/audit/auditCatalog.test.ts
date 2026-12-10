/**
 * Task #416 — self-verifying audit-action catalog.
 *
 * Two guarantees:
 *
 * (a) The catalog section in docs/audit-integrity.md and the
 *     `auditActionValues` constraint list are set-equal, so the doc can be
 *     handed to a security reviewer as an accurate inventory.
 *
 * (b) Every `action: "…"` string literal in non-test server/ + scripts/
 *     source is a constraint value. This is the guard for the
 *     `readiness_ack` bug class: an out-of-constraint action written with
 *     `as any` passes tsc but makes every insert blow up at the DB layer.
 *
 * The source scan is line-based and skips comment lines (`//`, `*`) —
 * JSDoc examples may mention hypothetical actions. Non-audit uses of an
 * `action:` object key (AI-chat tool payloads, PHI-classifier verdicts)
 * are excused by value via NON_AUDIT_ACTION_VALUES rather than by file,
 * so real audit emissions in those files stay covered.
 *
 * Honest boundary: this catches same-line string/template literals —
 * exactly the historical bug shape (`action: "readiness_ack"` behind an
 * object-level `as any`). An action passed as a VARIABLE is out of reach
 * for a text scan and is instead covered by the typed `AuditAction`
 * parameter on `appendAuditLog`/`createAuditLog` — which only `as any`
 * can defeat. Belt (types) + suspenders (this scan); neither alone.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { auditActionValues } from "@shared/schema";

const ROOT = process.cwd();
const DOC_PATH = path.join(ROOT, "docs", "audit-integrity.md");
const SCAN_DIRS = [path.join(ROOT, "server"), path.join(ROOT, "scripts")];

const ACTION_SET = new Set<string>(auditActionValues);

// `action:` object keys that are NOT audit actions (AI-chat tool calls,
// PHI-classifier verdicts, CSP report shapes). Excused by VALUE so that a
// real audit emission in the same files is still scanned.
const NON_AUDIT_ACTION_VALUES = new Set([
  "navigate",
  "click",
  "pass",
  "check",
  "block",
  "select",
  "schedule",
  "review",
  "redact",
  "interact",
  "deny",
]);

function walkTsFiles(dir: string, acc: string[]): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) return;
      walkTsFiles(full, acc);
      return;
    }
    if (!entry.name.endsWith(".ts")) return;
    if (entry.name.endsWith(".test.ts")) return;
    acc.push(full);
  });
  return acc;
}

describe("audit action catalog (docs/audit-integrity.md)", () => {
  const doc = fs.readFileSync(DOC_PATH, "utf8");
  const sectionStart = doc.indexOf("## Audit action catalog");
  const sectionEnd = doc.indexOf("## Related docs");

  it("has the catalog section", () => {
    expect(sectionStart).toBeGreaterThan(-1);
    expect(sectionEnd).toBeGreaterThan(sectionStart);
  });

  const section = sectionStart >= 0 ? doc.slice(sectionStart, sectionEnd) : "";

  // First cell of every table row: | `action_name` | …
  const documented = new Set<string>();
  const rowRe = /^\|\s*`([a-z0-9_]+)`\s*\|/gm;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(section)) !== null) {
    documented.add(m[1]);
  }

  it("every documented action exists in the constraint list (no stale rows)", () => {
    const stale: string[] = [];
    documented.forEach((a) => {
      if (!ACTION_SET.has(a)) stale.push(a);
    });
    expect(stale, `docs/audit-integrity.md lists actions missing from auditActionValues: ${stale.join(", ")}`).toEqual([]);
  });

  it("every constraint action is documented (full coverage)", () => {
    const missing: string[] = [];
    auditActionValues.forEach((a) => {
      if (!documented.has(a)) missing.push(a);
    });
    expect(missing, `auditActionValues entries missing from the docs/audit-integrity.md catalog: ${missing.join(", ")}`).toEqual([]);
  });
});

/**
 * Export-surface inventory: every `Content-Disposition` site under
 * server/routes/ must carry an explicit audit decision. Adding an
 * attachment/download response anywhere in the routes changes a count
 * below and fails this test until the new surface is either audited
 * (`file_downloaded` + details.op, documented in docs/audit-integrity.md)
 * or recorded here as a justified exception. This is what keeps "every
 * export is audited" true over time instead of a point-in-time claim.
 *
 * Not in scope: server/storage-adapter/ sets disposition headers when
 * serving stored objects — that surface is `GET /objects/*`, covered by
 * the entitlement check + `abac_scope_denied` deny-audit in uploads.ts.
 */
const EXPORT_DISPOSITION_INVENTORY: Record<
  string,
  { sites: number; decision: string }
> = {
  "server/routes/analysis.ts": {
    sites: 1,
    decision: "audited: theme_json",
  },
  "server/routes/connectionReadiness.ts": {
    sites: 2,
    decision: "audited: connection_evidence_csv, connection_evidence_pdf",
  },
  "server/routes/diagnostics.ts": {
    sites: 1,
    decision: "audited: diagnostics_bundle",
  },
  "server/routes/download.ts": {
    sites: 3,
    decision:
      "audited: source_zip and windows_package (pinned archive stream; best-effort; PORTAL_ONLY must survive DB-down); exception: /api/download/env — public .env template, no instance data",
  },
  "server/routes/fabricMovement.ts": {
    sites: 3,
    decision:
      "audited: movement_definitions_json, movement_evidence_pack (csv + pdf branches of one audited evidence route)",
  },
  "server/routes/fidelityReport.ts": {
    sites: 2,
    decision: "audited: fidelity_report_csv, fidelity_estate_csv",
  },
  "server/routes/jobs.ts": {
    sites: 3,
    decision: "audited: (single download, no op), job_readme, bulk_download",
  },
  "server/routes/landingRequirements.ts": {
    sites: 2,
    decision: "audited: landing_requirements_csv, landing_requirements_xlsx",
  },
  "server/routes/metering.ts": {
    sites: 2,
    decision: "audited: metering_chargeback_csv, metering_chargeback_pdf",
  },
  "server/routes/pilotCoverage.ts": {
    sites: 1,
    decision: "audited: pilot_plan_csv, pilot_plan_md",
  },
  "server/routes/postprocess.ts": {
    sites: 1,
    decision:
      "exception: sidecar service-token PBIX fetch — machine-to-machine inside one job's pipeline, bracketed by *_claimed/*_completed rows",
  },
  "server/routes/punchList.ts": {
    sites: 2,
    decision: "audited: punch_list_csv, punch_list_md",
  },
  "server/routes/qvdRegistry/catalogImport.ts": {
    sites: 1,
    decision: "audited: registry_csv_template",
  },
  "server/routes/translationReport.ts": {
    sites: 1,
    decision: "audited: translation_report_csv",
  },
  "server/routes/visualFidelity.ts": {
    sites: 1,
    decision:
      "exception: sidecar service-token PBIX fetch — machine-to-machine inside one job's pipeline, bracketed by *_claimed/*_completed rows",
  },
};

describe("export-surface inventory (Content-Disposition sites)", () => {
  it("every attachment route carries an explicit audit decision", () => {
    const routesDir = path.join(ROOT, "server", "routes");
    const files: string[] = [];
    walkTsFiles(routesDir, files);

    const found: Record<string, number> = {};
    files.forEach((file) => {
      const text = fs.readFileSync(file, "utf8");
      const count = (text.match(/Content-Disposition|\bres\.download\s*\(/g) ?? []).length;
      if (count > 0) found[path.relative(ROOT, file).split(path.sep).join("/")] = count;
    });

    const problems: string[] = [];
    Object.entries(found).forEach(([rel, count]) => {
      const entry = EXPORT_DISPOSITION_INVENTORY[rel];
      if (!entry) {
        problems.push(
          `${rel} has ${count} Content-Disposition site(s) but no inventory entry — make an audit decision (audit it with file_downloaded + details.op, or record a justified exception) and add it to EXPORT_DISPOSITION_INVENTORY.`,
        );
      } else if (entry.sites !== count) {
        problems.push(
          `${rel}: inventory says ${entry.sites} disposition site(s), source has ${count} — a surface was added or removed; re-decide its audit coverage and update the inventory + docs/audit-integrity.md.`,
        );
      }
    });
    Object.keys(EXPORT_DISPOSITION_INVENTORY).forEach((rel) => {
      if (!(rel in found)) {
        problems.push(`${rel} is in the inventory but has no Content-Disposition in source — remove the stale entry.`);
      }
    });

    expect(problems, problems.join("\n")).toEqual([]);
  });
});

describe("audit action literals in source", () => {
  it("every `action: \"…\"` literal in server/ + scripts/ is a constraint value", () => {
    const files: string[] = [];
    SCAN_DIRS.forEach((dir) => walkTsFiles(dir, files));
    expect(files.length).toBeGreaterThan(50); // sanity: the walk found the tree

    const violations: string[] = [];
    // Matches "x", 'x', and interpolation-free `x` template literals.
    const lineRe = /action:\s*["'`]([a-z0-9_]+)["'`]/g;

    files.forEach((file) => {
      const text = fs.readFileSync(file, "utf8");
      const lines = text.split("\n");
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        // Skip comment lines — JSDoc examples may cite hypothetical actions.
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) {
          return;
        }
        lineRe.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = lineRe.exec(line)) !== null) {
          const value = match[1];
          if (ACTION_SET.has(value)) continue;
          if (NON_AUDIT_ACTION_VALUES.has(value)) continue;
          violations.push(`${path.relative(ROOT, file)}:${idx + 1} — action "${value}" is not in auditActionValues`);
        }
      });
    });

    expect(
      violations,
      `Out-of-constraint audit action literals found (these inserts will fail the DB CHECK at runtime):\n${violations.join("\n")}\n` +
        `If the value is a NON-audit \`action:\` key, add it to NON_AUDIT_ACTION_VALUES in this test. ` +
        `If it is a new audit action, prefer a details.op variant under an existing action (see docs/audit-integrity.md).`,
    ).toEqual([]);
  });
});
