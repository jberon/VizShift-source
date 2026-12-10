/**
 * Task #250 — Security-posture report.
 *
 * Turns two threat-model guarantees that ship "conditionally closed"
 * into an honest, in-product signal instead of a silent default:
 *   - **G3** PHI-at-rest envelope encryption defaults to the Local KEK
 *     provider (KEK derived from `SESSION_SECRET`) unless
 *     `KEK_PROVIDER` selects an HSM/Key Vault backend.
 *   - **G7** application secrets default to the `env` provider unless
 *     `SECRETS_PROVIDER` selects Vault or CyberArk.
 *
 * Both are documented as acceptable within a 90-day HSM/Vault grace
 * window (see docs/operator-handoff.md, docs/honesty-policy.md), so the
 * default posture is **warn**, not **fail** — a hard-fail by default
 * would refuse to boot every existing compliant install. Operators who
 * want a fail-closed boot set `SECURITY_POSTURE_ENFORCEMENT=strict`.
 *
 * On "audited": the boot-time warning is emitted as a loud, stable-coded
 * structured log (WARN, shipped to the SIEM / Loki / Splunk pipeline per
 * the threat model's Information-Disclosure section) and the live posture
 * is exposed on `/api/health`. It is deliberately NOT written as a
 * tamper-evident `audit_logs` chain row: a boot config event is
 * operational telemetry rather than a user-on-PHI action, and minting a
 * new `audit_logs.action` value would require a client label-map edit
 * (`AuditLogTable` renders `actionConfig[log.action].icon` with no
 * unknown-action fallback) that belongs to the UX Consolidation task.
 *
 * Pure + synchronous: reads only `process.env`, so it is trivially
 * testable and safe to call both at boot and per health probe. The
 * provider classification mirrors `readinessChecks.ts` exactly (strong
 * KEK ∈ {azure, thales}; strong secrets ∈ {vault, cyberark}).
 */

export type PostureItemStatus = "enforced" | "operator_pending";

export interface PostureItem {
  /** Stable machine id — also used as the coarse health-surface key. */
  id: "kek-provider" | "secrets-provider";
  title: string;
  status: PostureItemStatus;
  /** Resolved provider name (never a secret value). */
  provider: string;
  /** Human-readable posture explanation. Safe to log — no secrets. */
  detail: string;
  /** Threat-model guarantee this maps to, for reviewer traceability. */
  guarantee: string;
  /** What the operator must do to move this to `enforced`. */
  remediation: string;
}

export interface SecurityPosture {
  environment: "production" | "development";
  /** `hardened` only when zero items are operator-pending. */
  status: "hardened" | "operator_action_required";
  items: PostureItem[];
  enforced: PostureItem[];
  operatorPending: PostureItem[];
}

const STRONG_KEK = new Set(["azure", "thales"]);
const STRONG_SECRETS = new Set(["vault", "cyberark"]);

function normalizeProvider(raw: string | undefined, fallback: string): string {
  const v = (raw ?? "").trim().toLowerCase();
  return v.length > 0 ? v : fallback;
}

function kekItem(): PostureItem {
  const provider = normalizeProvider(process.env.KEK_PROVIDER, "local");
  const strong = STRONG_KEK.has(provider);
  return {
    id: "kek-provider",
    title: "PHI envelope-encryption KEK",
    status: strong ? "enforced" : "operator_pending",
    provider,
    detail: strong
      ? `Data-encryption keys are wrapped by an external KEK provider (${provider}).`
      : "Data-encryption keys are wrapped by the Local KEK provider, which derives the KEK from SESSION_SECRET. A stolen backup plus a leaked SESSION_SECRET would expose PHI.",
    guarantee: "G3 (threat_model)",
    remediation:
      "Set KEK_PROVIDER=azure or KEK_PROVIDER=thales and provision the HSM/Key Vault (operator-handoff §2.1).",
  };
}

function secretsItem(): PostureItem {
  const provider = normalizeProvider(process.env.SECRETS_PROVIDER, "env");
  const strong = STRONG_SECRETS.has(provider);
  return {
    id: "secrets-provider",
    title: "Application secrets provider",
    status: strong ? "enforced" : "operator_pending",
    provider,
    detail: strong
      ? `Secrets are sourced from an external secrets manager (${provider}) with rotation support.`
      : "Secrets are sourced from the process environment (.env). There is no central rotation or lease renewal; a host compromise exposes every secret at once.",
    guarantee: "G7 (threat_model)",
    remediation:
      "Set SECRETS_PROVIDER=vault or SECRETS_PROVIDER=cyberark and wire ESO+Vault / CyberArk (operator-handoff §1.5).",
  };
}

export function computeSecurityPosture(): SecurityPosture {
  const environment =
    process.env.NODE_ENV === "production" ? "production" : "development";
  const items = [kekItem(), secretsItem()];
  const operatorPending = items.filter((i) => i.status === "operator_pending");
  const enforced = items.filter((i) => i.status === "enforced");
  return {
    environment,
    status: operatorPending.length === 0 ? "hardened" : "operator_action_required",
    items,
    enforced,
    operatorPending,
  };
}

/**
 * Coarse, secret-free projection for the public `/api/health` surface.
 * Publishes only which controls are enforced vs operator-pending (by
 * id + human title) — consistent with the endpoint already publishing
 * db/storage/ai/sidecar status. The `detail`/`remediation`/`provider`
 * narrative (which names SESSION_SECRET) stays off the public endpoint;
 * admins see the full items via the readiness wizard.
 */
export interface SecurityPostureHealth {
  status: "hardened" | "operator_action_required";
  environment: "production" | "development";
  enforced: Array<{ id: string; title: string }>;
  operatorPending: Array<{ id: string; title: string }>;
}

export function securityPostureForHealth(
  posture: SecurityPosture = computeSecurityPosture(),
): SecurityPostureHealth {
  const project = (i: PostureItem) => ({ id: i.id, title: i.title });
  return {
    status: posture.status,
    environment: posture.environment,
    enforced: posture.enforced.map(project),
    operatorPending: posture.operatorPending.map(project),
  };
}

/**
 * True when the operator has opted into a fail-closed boot: production
 * refuses to start while any posture item is operator-pending. Default
 * (`warn`, or unset) keeps existing installs booting through their
 * documented 90-day HSM/Vault grace window.
 */
export function postureEnforcementIsStrict(): boolean {
  return (
    (process.env.SECURITY_POSTURE_ENFORCEMENT ?? "warn").trim().toLowerCase() ===
    "strict"
  );
}
