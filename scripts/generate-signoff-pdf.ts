// Generates docs/go-live-signoff.pdf — a printable, signable checklist the
// customer platform team uses to record go-live approval. Uses jsPDF
// (already in the dep tree).
//
// Usage:  npx tsx scripts/generate-signoff-pdf.ts
// Output: docs/go-live-signoff.pdf

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { jsPDF } from "jspdf";

const OUT = join(process.cwd(), "docs", "go-live-signoff.pdf");

interface Section {
  title: string;
  items: string[];
}

const SECTIONS: Section[] = [
  {
    title: "1. Production boot guards (validateProductionSecrets)",
    items: [
      "NODE_ENV=production",
      "SESSION_SECRET set, >=32 chars (G9)",
      "SHARED_GATE_PASSWORD set, !=\"vizshift\", >=12 chars (G9)",
      "MSSQL_CONNECTION_STRING points at production SQL Server (not the demo container)",
      "WORKER_MODE=supervised (app-managed worker child) or external + worker process running (Task #124)",
      "If STORAGE_DRIVER=s3: UPLOAD_MODE set (Task #130)",
      "preflight-go-live.sh exits 0",
    ],
  },
  {
    title: "2. Identity + access (handoff Sec.1.4)",
    items: [
      "OIDC or SAML configured against the customer IdP (Entra ID / ADFS)",
      "AD/Entra group -> VizShift role mapping reviewed in /admin/group-role-mapping",
      "Break-glass local admin created (self-registration removed; invites/SSO JIT only)",
      "Initial admin / analyst / viewer rosters signed off by IAM owner",
    ],
  },
  {
    title: "3. Secrets + encryption (handoff Sec.1.5, Sec.2.1)",
    items: [
      "SECRETS_PROVIDER=vault, ESO+Vault wired in cluster",
      "KEK_PROVIDER=azure_key_vault OR thales_ciphertrust (NOT local)",
      "Existing PHI blobs re-wrapped under HSM KEK (scripts/encrypt-existing-blobs.ts)",
      "Vault AppRole secret-id rotation cadence agreed with platform team",
    ],
  },
  {
    title: "4. Network + transport (handoff Sec.1.7)",
    items: [
      "HTTPS termination at nginx/F5 with valid customer-issued certificate",
      "Default-deny NetworkPolicy + per-egress allowlist applied (Helm chart)",
      "S3 bucket policy denies non-SSE-KMS PutObject",
      "Audit-bucket-encryption hourly cronjob scheduled (Task #130)",
    ],
  },
  {
    title: "5. Backup + disaster recovery (handoff Sec.2.3, project #141)",
    items: [
      "Nightly BACKUP DATABASE (sqlcmd) + storage rsync configured",
      "Backups stored on a separate substrate from the production SQL Server",
      "Signed end-to-end DR exercise run; evidence/dr-*.md archived",
      "RPO (<=1h) and RTO (<=4h) measured (not just designed)",
    ],
  },
  {
    title: "6. AI governance (handoff Sec.2.5)",
    items: [
      "AI provider points at a customer-controlled OpenAI / Azure OpenAI tenant",
      "Per-org PHI policy commissioned in /admin/phi-policy (mode + MRN regex + name allowlist)",
      "If mode=allow_with_consent: consent-recording workflow agreed with privacy office",
      "OR confirm AI features will remain disabled at go-live",
    ],
  },
  {
    title: "7. Pilot + operational readiness (handoff Sec.1.15)",
    items: [
      "60-day pilot charter signed (docs/pilot-charter.md)",
      "Pilot environment provisioned + isolated from production data",
      "Week-4 + week-8 go/no-go reviews scheduled on platform-team calendar",
      "Operator runbook reviewed by on-call rotation",
    ],
  },
  {
    title: "8. Compliance + audit",
    items: [
      "Audit log retention configured for 7 years (HIPAA)",
      "Audit chain verification (scripts/anchor-audit-chain.ts) on a schedule",
      "Privacy office sign-off on the data flow diagram in threat_model.md",
      "Security team sign-off on the dependency audit (npm audit --omit=dev clean)",
    ],
  },
];

const doc = new jsPDF({ unit: "pt", format: "letter" });
const PAGE_W = doc.internal.pageSize.getWidth();
const PAGE_H = doc.internal.pageSize.getHeight();
const MARGIN_X = 54;
const MARGIN_Y_TOP = 54;
const MARGIN_Y_BOT = 72;

let y = MARGIN_Y_TOP;

function ensureSpace(lines: number, lineHeight = 14) {
  if (y + lines * lineHeight > PAGE_H - MARGIN_Y_BOT) {
    doc.addPage();
    y = MARGIN_Y_TOP;
  }
}

function writeWrapped(text: string, indent: number, lineHeight = 13, options: { font?: "normal" | "bold"; size?: number } = {}) {
  doc.setFont("helvetica", options.font ?? "normal");
  doc.setFontSize(options.size ?? 10);
  const lines = doc.splitTextToSize(text, PAGE_W - MARGIN_X * 2 - indent);
  ensureSpace(lines.length, lineHeight);
  for (const line of lines) {
    doc.text(line, MARGIN_X + indent, y);
    y += lineHeight;
  }
}

// Header
doc.setFont("helvetica", "bold");
doc.setFontSize(18);
doc.text("VizShift — Go-Live Sign-Off", MARGIN_X, y);
y += 26;
doc.setFont("helvetica", "normal");
doc.setFontSize(10);
doc.text("Customer platform team — pre-production approval checklist", MARGIN_X, y);
y += 14;
doc.text("Generated: " + new Date().toISOString().slice(0, 10), MARGIN_X, y);
y += 22;

writeWrapped(
  "Every box below must be checked and the section sign-offs collected before flipping NODE_ENV=production. " +
    "Each item maps to a specific guard, doc, or operator-handoff section. Run scripts/preflight-go-live.sh " +
    "and verify it exits 0 before signing.",
  0,
  13,
  { size: 10 },
);
y += 10;

// Sections
for (const section of SECTIONS) {
  ensureSpace(3, 16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(section.title, MARGIN_X, y);
  y += 16;
  for (const item of section.items) {
    ensureSpace(2, 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    // checkbox
    doc.rect(MARGIN_X + 2, y - 9, 9, 9);
    writeWrapped(item, 18, 13, { size: 10 });
  }
  y += 6;
}

// Sign-off block
ensureSpace(20, 14);
y += 10;
doc.setFont("helvetica", "bold");
doc.setFontSize(12);
doc.text("Sign-offs", MARGIN_X, y);
y += 18;

const signers: Array<[string, string]> = [
  ["Platform Owner", "Confirms infrastructure, networking, backup/DR"],
  ["Security Owner", "Confirms HSM, secrets, dependency audit, threat model"],
  ["Privacy Owner", "Confirms PHI policy, audit retention, AI data flow"],
  ["Pilot Sponsor", "Confirms pilot charter signed, schedule on calendar"],
];

for (const [role, scope] of signers) {
  ensureSpace(4, 14);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(role + ":", MARGIN_X, y);
  doc.setFont("helvetica", "normal");
  doc.text(scope, MARGIN_X + 100, y);
  y += 14;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Name: ", MARGIN_X, y);
  doc.line(MARGIN_X + 40, y + 1, MARGIN_X + 260, y + 1);
  doc.text("Signature: ", MARGIN_X + 280, y);
  doc.line(MARGIN_X + 340, y + 1, PAGE_W - MARGIN_X, y + 1);
  y += 18;
  doc.text("Date: ", MARGIN_X, y);
  doc.line(MARGIN_X + 40, y + 1, MARGIN_X + 160, y + 1);
  y += 24;
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.from(doc.output("arraybuffer")));
console.log("Wrote " + OUT);
