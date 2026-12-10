/**
 * Per-upstream probe credentials for the QVD registry drift detector
 * (Task #38).
 *
 * The credential-free TCP probe added in Task #32 catches "host is gone"
 * but cannot tell a renamed-table from a healthy one — the two most
 * common drift modes after the first month in production. With a stored
 * read-only login, the validator can run a real `SELECT TOP 0` and
 * report `table_missing` accurately.
 *
 * Storage model: credentials are scoped to a host:port (and kind) so
 * one stored login covers every registry row pointing at the same DB
 * server. Keyed in `app_settings` under `qvdProbeCredentials.<fp>`
 * where the fingerprint is `<kind>:<host>:<port>` lowercased. Values
 * are encrypted with `secretCrypto` (AES-256-GCM) — same envelope as
 * the catalog credentials and the AI key, so secret rotation is the
 * existing SESSION_SECRET-rotation lever.
 *
 * The probe never receives the credential object directly through any
 * route input. Admins write/clear creds through the dedicated endpoints;
 * the validator looks them up by fingerprint at probe time.
 */
import { X509Certificate } from "node:crypto";
import { z } from "zod";
import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";
import { normalizeFabricAuthMode, type FabricAuthMode } from "@shared/fabricProbeAuth";
import { encryptSecret, decryptSecret } from "./secretCrypto";
import { storage, type IStorage } from "../storage";
import { parseHostPort } from "./qvdRegistryProbe";

const KEY_PREFIX = "qvdProbeCredentials.";
// Strict fingerprint shapes (Task #63 hardening): only two forms are
// accepted to keep stored keys unambiguous and to prevent accidentally
// keying credentials at oddly-formed multi-colon hosts.
//   1. `<kind>:<host>:<port>`         — host: alphanumerics, `.`, `-`, `_`
//   2. `oracle:tns:<tnsName>:0`       — TNS-only Oracle entry; tnsName
//                                       is alias chars only (`a-z0-9._-`)
// Both forms are lowercased before storage by `fingerprintFor`.
// Case-insensitive: callers may hand mixed-case input to
// `setProbeCredential` / `deleteProbeCredential`; canonicalization
// downstream lowercases before storage.
const FP_HOST_PORT_RE = /^[a-z_]+:[a-z0-9._-]+:\d+$/i;
const FP_ORACLE_TNS_RE = /^oracle:tns:[a-z0-9._-]+:0$/i;

export const persistedProbeCredentialSchema = z
  .object({
    user: z.string().max(256),
    password: z.string().max(1024),
    database: z.string().max(256).optional(),
    trustServerCertificate: z.boolean().optional(),
    allowPlaintext: z.boolean().optional(),
    tenantId: z.string().max(200).optional(),
    authMode: z.enum(["client_secret", "certificate", "default_azure"]).optional(),
    certificatePem: z.string().max(65536).optional(),
    certificateNotAfter: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export type ProbeCredential = z.infer<typeof persistedProbeCredentialSchema>;

type ProbeCredentialReadStorage = Pick<IStorage, "getAppSetting">;
type ProbeCredentialWriteStorage = Pick<IStorage, "setAppSetting">;
type ProbeCredentialCreateStorage = Pick<IStorage, "createAppSettingIfAbsent">;
type ProbeCredentialDeleteStorage = Pick<IStorage, "deleteAppSetting">;
type ProbeCredentialListStorage = Pick<IStorage, "listAppSettingsWithPrefix">;

function decryptProbeCredential(value: string): ProbeCredential | null {
  try {
    const decoded: unknown = JSON.parse(decryptSecret(value));
    const parsed = persistedProbeCredentialSchema.safeParse(decoded);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const DB_KINDS = new Set<QvdUpstreamKind>([
  "sql_server",
  "postgres",
  "mysql",
  "oracle",
  "fabric_warehouse", // Entra service principal (tenantId + clientId + secret)
  // `rest` deliberately absent (Task #468): fingerprintFor returns null —
  // like file kinds — because the registry never stores API credentials
  // (header names only). Credential-transition reporting treats a move to
  // rest exactly like a move to parquet/csv: any stored DB sign-in is
  // reported stranded, never silently carried.
]);

const DEFAULT_PORTS: Partial<Record<QvdUpstreamKind, number>> = {
  sql_server: 1433,
  postgres: 5432,
  mysql: 3306,
  oracle: 1521,
  fabric_warehouse: 1433, // workspace SQL endpoint — same TDS port
};

/**
 * Compute the fingerprint a registry entry's credentials are stored
 * under. Returns null when the entry is not a probeable DB kind or has
 * no resolvable host (TNS-only oracle, blank server, …).
 */
export function fingerprintFor(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
): string | null {
  if (!DB_KINDS.has(kind)) return null;
  // Task #63: TNS-only oracle entries get a synthetic
  // `oracle:tns:<tnsName>:0` fingerprint so credentials can be stored
  // without a host:port. The lowercased form is canonical.
  if (kind === "oracle" && !cfg.server && cfg.tnsName && cfg.tnsName.trim()) {
    // Task #63: only TNS *aliases* (chars `[a-z0-9._-]+`) are
    // eligible as credential fingerprint keys. Inline
    // `(DESCRIPTION=(ADDRESS=...))` descriptors are valid in the
    // registry row's `tnsName` (the probe forwards them verbatim to
    // oracledb) but cannot key a credential — keying at an opaque
    // multi-line descriptor is brittle. Return null so the
    // credential-setup UI doesn't surface an unusable fingerprint.
    const trimmed = cfg.tnsName.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return null;
    return `oracle:tns:${trimmed.toLowerCase()}:0`;
  }
  if (!cfg.server) return null;
  const def = DEFAULT_PORTS[kind];
  if (def === undefined) return null;
  const hp = parseHostPort(cfg.server, def);
  if (!hp) return null;
  return `${kind}:${hp.host.toLowerCase()}:${hp.port}`;
}

export function settingsKeyFor(fingerprint: string): string {
  return `${KEY_PREFIX}${fingerprint}`;
}

// ─── Certificate expiry extraction (Task #433) ─────────────────────────
// Matches every complete CERTIFICATE block in a PEM bundle. Key blocks
// (PRIVATE KEY / EC PRIVATE KEY / …) are deliberately NOT matched — the
// expiry lives on the certificate alone.
const PEM_CERT_BLOCK_RE =
  /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

export type CertificateNotAfterExtraction =
  | { ok: true; notAfter: string }
  | { ok: false; error: string };

/**
 * Extract the `notAfter` expiry instant from a PEM bundle's
 * certificate(s) via `node:crypto` X509 parsing (Task #433).
 *
 * Strict on purpose: a bundle with no CERTIFICATE block, or with ANY
 * corrupt CERTIFICATE block, is an error — bad bundles must fail at
 * save time with an actionable message, not at the next validator run
 * with an opaque AADSTS error. When several certificates are present
 * (e.g. a chain), the EARLIEST expiry wins: sign-in stops working the
 * moment any link in the chain lapses, so that is the honest date to
 * warn about. Error strings never include PEM material.
 */
export function extractCertificateNotAfter(
  pem: string,
): CertificateNotAfterExtraction {
  const blocks = pem.match(PEM_CERT_BLOCK_RE) ?? [];
  if (blocks.length === 0) {
    return {
      ok: false,
      error:
        "no certificate block found in the PEM bundle — it contains only key material or is not PEM at all",
    };
  }
  let earliest: Date | null = null;
  for (let i = 0; i < blocks.length; i++) {
    let cert: X509Certificate;
    try {
      cert = new X509Certificate(blocks[i]);
    } catch {
      return {
        ok: false,
        error: `certificate block ${i + 1} of ${blocks.length} is not a valid X.509 certificate`,
      };
    }
    const notAfter = new Date(cert.validTo);
    if (Number.isNaN(notAfter.getTime())) {
      return {
        ok: false,
        error: `certificate block ${i + 1} of ${blocks.length} has an unreadable expiry date`,
      };
    }
    if (!earliest || notAfter < earliest) earliest = notAfter;
  }
  return { ok: true, notAfter: earliest!.toISOString() };
}

export function isValidFingerprint(fp: string): boolean {
  return (
    typeof fp === "string" &&
    fp.length <= 200 &&
    (FP_ORACLE_TNS_RE.test(fp) || FP_HOST_PORT_RE.test(fp))
  );
}

/**
 * Canonicalize a fingerprint to match what `fingerprintFor` produces:
 * lowercase kind + lowercase host. Without this, an admin who PUTs
 * `sql_server:DB01.corp:1433` would store under a key that
 * `fingerprintFor` never looks up (it always emits the lowercased
 * form). Applied on every write/delete so storage keys stay
 * canonical regardless of input casing.
 */
export function canonicalizeFingerprint(fp: string): string {
  // Try extended form first (kind:tns:tnsname:port — Task #63).
  const tns = /^([a-z_]+):tns:([^:]+):(\d+)$/i.exec(fp);
  if (tns) {
    const [, kind, name, port] = tns;
    return `${kind.toLowerCase()}:tns:${name.toLowerCase()}:${port}`;
  }
  const m = /^([a-z_]+):([^:]+):(\d+)$/i.exec(fp);
  if (!m) return fp;
  const [, kind, host, port] = m;
  return `${kind.toLowerCase()}:${host.toLowerCase()}:${port}`;
}

/** Look up a stored credential for an entry; returns null when none / undecryptable. */
export async function getProbeCredentialFor(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
  credentialStorage: ProbeCredentialReadStorage = storage,
): Promise<ProbeCredential | null> {
  const fp = fingerprintFor(kind, cfg);
  if (!fp) return null;
  const stored = await credentialStorage.getAppSetting(settingsKeyFor(fp));
  if (!stored) return null;
  return decryptProbeCredential(stored.value);
}

function buildStoredProbeCredential(
  fingerprint: string,
  cred: ProbeCredential,
): { key: string; encryptedValue: string } {
  if (!isValidFingerprint(fingerprint)) {
    throw new Error("invalid fingerprint");
  }
  const pem = cred.certificatePem?.trim();
  // Task #433: stamp the certificate's expiry alongside the PEM on EVERY
  // write path (admin PUT, retarget carry-over, future bulk import) —
  // always recomputed from the PEM itself, never trusted from the
  // caller. Extraction failure stores no date rather than blocking the
  // write: the PUT route rejects unparseable bundles up front with a
  // 400, and legacy blobs being carried over must keep moving even when
  // their PEM predates that check.
  const extracted = pem ? extractCertificateNotAfter(pem) : null;
  const payload: ProbeCredential = {
    user: cred.user,
    password: cred.password,
    ...(cred.database ? { database: cred.database } : {}),
    ...(cred.trustServerCertificate ? { trustServerCertificate: true } : {}),
    ...(cred.allowPlaintext ? { allowPlaintext: true } : {}),
    ...(cred.tenantId?.trim() ? { tenantId: cred.tenantId.trim() } : {}),
    // Task #418: Fabric sign-in mode + certificate PEM. The PEM is
    // secret material — same encrypted envelope as `password`.
    ...(cred.authMode ? { authMode: cred.authMode } : {}),
    ...(pem ? { certificatePem: pem } : {}),
    ...(extracted?.ok ? { certificateNotAfter: extracted.notAfter } : {}),
  };
  const validated = persistedProbeCredentialSchema.safeParse(payload);
  if (!validated.success) {
    throw new Error("invalid probe credential");
  }
  return {
    key: settingsKeyFor(canonicalizeFingerprint(fingerprint)),
    encryptedValue: encryptSecret(JSON.stringify(validated.data)),
  };
}

export async function setProbeCredential(
  fingerprint: string,
  cred: ProbeCredential,
  updatedBy: string | null,
  credentialStorage: ProbeCredentialWriteStorage = storage,
): Promise<void> {
  const stored = buildStoredProbeCredential(fingerprint, cred);
  await credentialStorage.setAppSetting(
    stored.key,
    stored.encryptedValue,
    updatedBy,
  );
}

export async function createProbeCredentialIfAbsent(
  fingerprint: string,
  cred: ProbeCredential,
  updatedBy: string | null,
  credentialStorage: ProbeCredentialCreateStorage = storage,
): Promise<boolean> {
  const stored = buildStoredProbeCredential(fingerprint, cred);
  return credentialStorage.createAppSettingIfAbsent(
    stored.key,
    stored.encryptedValue,
    updatedBy,
  );
}

export async function deleteProbeCredential(
  fingerprint: string,
  credentialStorage: ProbeCredentialDeleteStorage = storage,
): Promise<boolean> {
  if (!isValidFingerprint(fingerprint)) {
    throw new Error("invalid fingerprint");
  }
  return credentialStorage.deleteAppSetting(
    settingsKeyFor(canonicalizeFingerprint(fingerprint)),
  );
}

/** Kind segment of a fingerprint (`sql_server:host:1433` → `sql_server`). */
export function fingerprintKind(fingerprint: string): string {
  return fingerprint.split(":")[0]?.toLowerCase() ?? "";
}

/**
 * True when ANY credential blob is stored under this fingerprint —
 * including an undecryptable one (the admin sees that row in the
 * credentials tab and can clear/re-enter it, so for "does credentialed
 * validation cover this endpoint?" purposes it exists).
 */
export async function hasProbeCredential(
  fingerprint: string,
  credentialStorage: ProbeCredentialReadStorage = storage,
): Promise<boolean> {
  if (!isValidFingerprint(fingerprint)) return false;
  const stored = await credentialStorage.getAppSetting(
    settingsKeyFor(canonicalizeFingerprint(fingerprint)),
  );
  return !!stored;
}

/**
 * Decrypt the credential stored under an explicit fingerprint (Task
 * #361 — retarget carry-over needs a lookup keyed by fingerprint, not
 * by registry entry). Returns null when missing, undecryptable, or
 * malformed.
 */
export async function getProbeCredentialByFingerprint(
  fingerprint: string,
  credentialStorage: ProbeCredentialReadStorage = storage,
): Promise<ProbeCredential | null> {
  if (!isValidFingerprint(fingerprint)) return null;
  const stored = await credentialStorage.getAppSetting(
    settingsKeyFor(canonicalizeFingerprint(fingerprint)),
  );
  if (!stored) return null;
  return decryptProbeCredential(stored.value);
}

export interface ProbeCredentialSummary {
  fingerprint: string;
  kind: QvdUpstreamKind;
  host: string;
  port: number;
  user: string;
  hasDatabase: boolean;
  trustServerCertificate: boolean;
  allowPlaintext: boolean;
  /** Fabric SP credentials only — lets the UI label the row correctly. */
  hasTenantId: boolean;
  /**
   * Fabric only (Task #418): how the probe signs in (`client_secret` /
   * `certificate` / `default_azure`). Legacy rows normalize to
   * `client_secret`. Null for every other kind and for undecryptable
   * rows.
   */
  authMode: FabricAuthMode | null;
  /** Fabric certificate mode: a PEM is stored (never echoed back). */
  hasCertificate: boolean;
  /**
   * Task #433: the stored certificate's `notAfter` instant (ISO), so
   * the credentials tab can warn BEFORE sign-ins start failing.
   * Metadata only — the PEM itself is never echoed. Null when no
   * certificate is stored or its expiry could not be read (legacy /
   * unparseable rows).
   */
  certificateNotAfter: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * List every stored probe credential as a non-secret summary (no
 * password). Decryption failures are surfaced with a sentinel
 * `user: "<undecryptable>"` so the admin sees the row exists and can
 * clear / re-enter it.
 */
export async function listProbeCredentials(
  credentialStorage: ProbeCredentialListStorage = storage,
): Promise<ProbeCredentialSummary[]> {
  const rows = await credentialStorage.listAppSettingsWithPrefix(KEY_PREFIX);
  const out: ProbeCredentialSummary[] = [];
  for (const row of rows) {
    const fp = row.key.slice(KEY_PREFIX.length);
    // Try the TNS-extended form first (Task #63).
    const tns = /^([a-z_]+):tns:([^:]+):(\d+)$/.exec(fp);
    const m = tns ?? /^([a-z_]+):([^:]+):(\d+)$/.exec(fp);
    if (!m) continue;
    const [, kindStr, hostOrName, portStr] = m;
    const host = tns ? `tns:${hostOrName}` : hostOrName;
    let user = "<undecryptable>";
    let hasDatabase = false;
    let trustServerCertificate = false;
    let allowPlaintext = false;
    let hasTenantId = false;
    let authMode: FabricAuthMode | null = null;
    let hasCertificate = false;
    let certificateNotAfter: string | null = null;
    const parsed = decryptProbeCredential(row.value);
    if (parsed) {
      user = parsed.user;
      hasDatabase = !!parsed.database;
      trustServerCertificate = parsed.trustServerCertificate === true;
      allowPlaintext = parsed.allowPlaintext === true;
      hasTenantId = !!parsed.tenantId;
      if ((kindStr as QvdUpstreamKind) === "fabric_warehouse") {
        authMode = normalizeFabricAuthMode(parsed.authMode);
      }
      hasCertificate = !!parsed.certificatePem;
      // Task #433: stored expiry wins; rows written before extraction
      // existed get a lazy derive from their PEM so the warning covers
      // them without a re-save. Still-unparseable PEMs stay null — the
      // UI shows nothing rather than a fabricated date.
      certificateNotAfter =
        typeof parsed.certificateNotAfter === "string"
          ? parsed.certificateNotAfter
          : null;
      if (!certificateNotAfter && parsed.certificatePem) {
        const extracted = extractCertificateNotAfter(parsed.certificatePem);
        if (extracted.ok) certificateNotAfter = extracted.notAfter;
      }
    }
    out.push({
      fingerprint: fp,
      kind: kindStr as QvdUpstreamKind,
      host,
      port: Number(portStr),
      user,
      hasDatabase,
      trustServerCertificate,
      allowPlaintext,
      hasTenantId,
      authMode,
      hasCertificate,
      certificateNotAfter,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
      updatedBy: row.updatedBy,
    });
  }
  out.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  return out;
}
