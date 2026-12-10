/**
 * Task #414 — Fabric pilot preflight: zero-to-green connection checker.
 *
 * Runs the ordered ladder DNS → TCP → TLS → sign-in → zero-row query
 * against ONE registry entry and reports every stage in the counterpart's
 * language: which setting is wrong, which portal fixes it, who grants it.
 *
 * Honesty rules (same contract as the drift probe + the probe-message
 * export boundary):
 *   - Raw driver exception text NEVER enters a stage result. The
 *     classifier maps known error shapes onto plain-language guidance and
 *     keeps only bare, structured codes (AADSTS7000215, ELOGIN, 28P01…).
 *     Driver messages can name login users — they stay out of reports.
 *   - A stage only claims `pass` when the underlying signal proved it.
 *     DNS and TCP run as real independent stages, but TLS/sign-in/query
 *     are classified from ONE credentialed driver attempt — TLS is
 *     negotiated INSIDE each wire protocol (TDS / Postgres / MySQL), so a
 *     raw `tls.connect` against the port would lie about what the driver
 *     actually does.
 *   - Entra (AADSTS) failures happen at the token endpoint BEFORE any
 *     warehouse connection, so the TLS stage reads "not reached" there —
 *     it would be a fabrication to claim the warehouse channel was tested.
 *   - Oracle's driver negotiates its own transport (TCPS / native
 *     encryption); the TLS stage is honestly "skipped" for Oracle.
 *   - Unclassifiable driver errors land on the earliest UNPROVEN stage
 *     with an honest "could not classify" detail — never a guessed fix.
 *   - The run is read-only: it never stamps the registry row's status
 *     (the drift detector owns stamping) and stores nothing.
 */
import { lookup as dnsLookupReal } from "node:dns/promises";
import net from "node:net";

import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";
import {
  classifyConnectionStatus,
  type ConnectionStatusDisplay,
} from "@shared/connectionStatus";
import {
  PREFLIGHT_STAGE_TITLES,
  type PreflightFix,
  type PreflightReport,
  type PreflightStage,
  type PreflightStageId,
  type PreflightStageStatus,
} from "@shared/preflight";
import {
  defaultTcpProbe,
  parseHostPort,
  type DbProbeFn,
  type GetCredentialsFn,
  type TcpProbeFn,
} from "./qvdRegistryProbe";
import { fingerprintFor } from "./qvdProbeCredentials";

// ---------------------------------------------------------------------------
// Kinds + constants
// ---------------------------------------------------------------------------

/** Kinds the ladder can actually exercise (host + credentialed driver).
 *  `rest` stays out (Task #468): the TLS/auth/query rungs classify ONE
 *  credentialed driver attempt, and rest has neither a driver nor stored
 *  credentials (header values never persist) — its rungs honestly read
 *  "Not supported" instead of fabricating a ladder from a TCP connect. */
const SQL_PREFLIGHT_KINDS: ReadonlySet<QvdUpstreamKind> = new Set([
  "sql_server",
  "fabric_warehouse",
  "postgres",
  "mysql",
  "oracle",
] as QvdUpstreamKind[]);

/**
 * Protocol default ports. `DEFAULT_PORTS` in the probe module is not
 * exported (and adding exports there risks hardcoded vi.mock factories
 * in existing tests), so these wire-protocol constants are restated;
 * the server-string parser itself (`parseHostPort`) IS the probe
 * module's — both probes must resolve the same connect target.
 */
const PREFLIGHT_DEFAULT_PORTS: Partial<Record<QvdUpstreamKind, number>> = {
  sql_server: 1433,
  postgres: 5432,
  mysql: 3306,
  oracle: 1521,
  fabric_warehouse: 1433,
};

const KIND_LABELS: Partial<Record<QvdUpstreamKind, string>> = {
  sql_server: "SQL Server (on-premises)",
  fabric_warehouse: "Microsoft Fabric Warehouse",
  postgres: "PostgreSQL",
  mysql: "MySQL",
  oracle: "Oracle",
};

export function preflightKindLabel(kind: QvdUpstreamKind): string {
  return KIND_LABELS[kind] ?? kind;
}

/** Doc-verified egress target for Fabric workspace SQL endpoints. */
const FABRIC_HOST_SUFFIX = "*.datawarehouse.fabric.microsoft.com";

// ---------------------------------------------------------------------------
// Injectable deps
// ---------------------------------------------------------------------------

export type DnsLookupFn = (
  host: string,
) => Promise<Array<{ address: string; family: number }>>;

export interface PreflightDeps {
  dnsLookup?: DnsLookupFn;
  tcpProbe?: TcpProbeFn;
  dbProbe?: DbProbeFn;
  getCredentials?: GetCredentialsFn;
  timeouts?: { dnsMs?: number; tcpMs?: number; driverMs?: number };
}

const DEFAULT_TIMEOUTS = { dnsMs: 4000, tcpMs: 4000, driverMs: 10000 };

// ---------------------------------------------------------------------------
// Small builders
// ---------------------------------------------------------------------------

interface StageSlice {
  status: PreflightStageStatus;
  detail: string;
  code?: string;
  fix?: PreflightFix;
}

function makeStage(
  stage: PreflightStageId,
  slice: StageSlice,
  durationMs = 0,
): PreflightStage {
  return {
    stage,
    title: PREFLIGHT_STAGE_TITLES[stage],
    status: slice.status,
    detail: slice.detail,
    ...(slice.code ? { code: slice.code } : {}),
    ...(slice.fix ? { fix: slice.fix } : {}),
    durationMs,
  };
}

function pass(detail: string, code?: string): StageSlice {
  return { status: "pass", detail, ...(code ? { code } : {}) };
}
function fail(detail: string, code: string | undefined, fix: PreflightFix): StageSlice {
  return { status: "fail", detail, ...(code ? { code } : {}), fix };
}
function skipped(detail: string, fix?: PreflightFix): StageSlice {
  return { status: "skipped", detail, ...(fix ? { fix } : {}) };
}
function notSupported(detail: string, fix?: PreflightFix): StageSlice {
  return { status: "not_supported", detail, ...(fix ? { fix } : {}) };
}
function notReached(afterStage: string): StageSlice {
  return skipped(`Not reached — fix the ${afterStage} stage first.`);
}

/**
 * Pull a bare structured code off a driver error string. The db probe
 * formats failures as "CODE: message"; we keep the code, drop the message.
 */
/**
 * Bare-code allowlist — the ONLY token shapes allowed to cross the
 * export boundary as `stage.code`: node/driver constants (ECONNREFUSED,
 * HANDSHAKE_SSL_ERROR — uppercase alnum/underscore), 5-char SQLSTATEs
 * (28P01, 3D000), plain numeric codes (1045, 18456). A driver message
 * can lead with ANYTHING (usernames, tenant labels, hostnames), so an
 * unrecognized leading token is dropped — never exported.
 */
const SAFE_CODE_RE = /^(?:[A-Z][A-Z0-9_]{2,39}|[0-9A-Z]{5}|\d{3,7})$/;

export function extractErrorCode(error: string): string | undefined {
  const aadsts = /AADSTS(\d+)/.exec(error);
  if (aadsts) return `AADSTS${aadsts[1]}`;
  const ora = /ORA-(\d{4,5})/.exec(error);
  if (ora) return `ORA-${ora[1]}`;
  const lead = /^([A-Za-z0-9_.-]{2,40}):/.exec(error);
  if (lead && SAFE_CODE_RE.test(lead[1])) return lead[1];
  return undefined;
}

/** database/schema/table (or TNS alias / probe-query) description. */
export function describePreflightTarget(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
): string {
  if (cfg.query && cfg.query.trim()) {
    return "custom probe query (configured on the entry)";
  }
  const parts = [cfg.database, cfg.schema, cfg.table].filter(
    (p): p is string => typeof p === "string" && p.trim().length > 0,
  );
  if (parts.length > 0) return parts.join(".");
  if (kind === "oracle" && cfg.tnsName && cfg.tnsName.trim()) {
    return `TNS alias ${cfg.tnsName.trim()}`;
  }
  return "no probe object configured on the entry";
}

// ---------------------------------------------------------------------------
// DNS / TCP failure classification
// ---------------------------------------------------------------------------

export function classifyDnsFailure(
  kind: QvdUpstreamKind,
  host: string,
  errCode: string | undefined,
): StageSlice {
  const code = errCode ?? "DNS_ERROR";
  if (code === "ENOTFOUND") {
    if (kind === "fabric_warehouse") {
      return fail(
        `The endpoint name "${host}" did not resolve — usually a typo in the workspace SQL endpoint.`,
        code,
        {
          summary: "The SQL endpoint string on this entry is wrong.",
          setting:
            "In the Fabric portal, open the warehouse → SQL analytics endpoint → copy the SQL connection string, and paste it into this entry's server field.",
          owner:
            "Registry admin (edits the entry); Fabric workspace admin (provides the endpoint).",
        },
      );
    }
    return fail(
      `The server name "${host}" did not resolve from the app server.`,
      code,
      {
        summary:
          "Typo in the server name, or the app server is missing the DNS suffix for short names.",
        setting:
          "Verify the hostname with the DBA or network team; if short names fail, use the fully-qualified name (host.domain.example.org) or the published IP.",
        owner: "Network/DNS team.",
      },
    );
  }
  // EAI_AGAIN / our own DNS_TIMEOUT — the resolver itself did not answer.
  return fail(
    `DNS itself did not answer for "${host}" (lookup ${code === "DNS_TIMEOUT" ? "timed out" : `failed with ${code}`}) — the app server's DNS resolver is unreachable or overloaded.`,
    code,
    {
      summary: "The app server cannot reach its own DNS resolver.",
      setting:
        "Ask the network team to check this app server's DNS configuration (resolv.conf / DHCP-assigned resolvers) and connectivity to it.",
      owner: "Network/DNS team.",
    },
  );
}

export function classifyTcpFailure(
  kind: QvdUpstreamKind,
  host: string,
  port: number,
  error: string | undefined,
): StageSlice {
  const text = error ?? "";
  const kindLabel = preflightKindLabel(kind);
  if (/ECONNREFUSED/.test(text)) {
    return fail(
      `The host answered but refused TCP port ${port} — nothing is listening there, or a firewall actively resets the connection.`,
      "ECONNREFUSED",
      kind === "fabric_warehouse"
        ? {
            summary: "Outbound traffic to the Fabric endpoint is being blocked or reset.",
            setting: `Ask the network team to allow outbound (egress) TCP 1433 from this app server to ${FABRIC_HOST_SUFFIX}.`,
            owner: "Network/firewall team.",
          }
        : {
            summary: `The ${kindLabel} service isn't listening on ${host}:${port}, or a firewall resets the port.`,
            setting: `Confirm with the DBA that the service listens on ${host}:${port}, and ask the network team to allow TCP ${port} from this app server.`,
            owner: "Network/firewall team + DBA.",
          },
    );
  }
  if (/EHOSTUNREACH|ENETUNREACH/.test(text)) {
    return fail(
      `No network route from the app server to ${host} — the traffic has nowhere to go before any firewall even sees it.`,
      /EHOSTUNREACH/.test(text) ? "EHOSTUNREACH" : "ENETUNREACH",
      {
        summary: "Routing between the app server and the endpoint is missing.",
        setting:
          "Ask the network team to check routes/VPN/peering between this app server's subnet and the endpoint.",
        owner: "Network team.",
      },
    );
  }
  // Timeout — silently dropped, the classic egress-firewall signature.
  return fail(
    kind === "fabric_warehouse"
      ? `No answer on TCP 1433 — outbound (egress) traffic to Fabric is being dropped, typically by the corporate firewall.`
      : `No answer on TCP ${port} — a firewall between the app server and the database is silently dropping the traffic.`,
    "ETIMEDOUT",
    kind === "fabric_warehouse"
      ? {
          summary: "Egress to the Fabric SQL endpoint is blocked.",
          setting: `Ask the network team to allow outbound TCP 1433 from this app server to ${FABRIC_HOST_SUFFIX}.`,
          owner: "Network/firewall team.",
        }
      : {
          summary: `TCP ${port} from this app server to ${host} is blocked.`,
          setting: `Ask the network team to open TCP ${port} from this app server to ${host} (default ${port} for ${kindLabel}).`,
          owner: "Network/firewall team.",
        },
  );
}

// ---------------------------------------------------------------------------
// Driver-outcome classification (TLS / sign-in / query from ONE attempt)
// ---------------------------------------------------------------------------

export interface DriverSlices {
  tls: StageSlice;
  auth: StageSlice;
  query: StageSlice;
}

interface CredFlags {
  trustServerCertificate?: boolean;
  allowPlaintext?: boolean;
}

const ENTRA_OWNER = "Microsoft Entra (identity) admin.";
const SECRET_SETTING =
  "Create a new client secret on the app registration (Microsoft Entra admin center → App registrations → your app → Certificates & secrets → New client secret), then re-save the stored probe credential with it.";

/** Entra token-endpoint rejections, keyed by bare AADSTS number. */
function aadstsFix(num: string): { detail: string; fix: PreflightFix } {
  switch (num) {
    case "7000215":
      return {
        detail:
          "Microsoft Entra refused to issue a token: it rejected the client secret.",
        fix: {
          summary: "The client secret is wrong or was regenerated.",
          setting: SECRET_SETTING,
          owner: ENTRA_OWNER,
        },
      };
    case "7000222":
      return {
        detail:
          "Microsoft Entra refused to issue a token: the client secret has expired.",
        fix: {
          summary: "The client secret reached its expiry date.",
          setting: SECRET_SETTING,
          owner: ENTRA_OWNER,
        },
      };
    case "700027":
      return {
        detail:
          "Microsoft Entra refused to issue a token: the certificate's thumbprint is not registered on the app registration.",
        fix: {
          summary:
            "The signing certificate is not uploaded to the app registration, so Entra cannot match its thumbprint.",
          setting:
            "Upload the certificate's .crt file to the app registration (Microsoft Entra admin center → App registrations → your app → Certificates & secrets → Certificates → Upload certificate), then re-run Preflight.",
          owner: ENTRA_OWNER,
        },
      };
    case "700016":
      return {
        detail:
          "Microsoft Entra does not recognize this application (client) ID in that tenant.",
        fix: {
          summary:
            "Wrong client ID, or the tenant ID belongs to a different directory than the app registration.",
          setting:
            "Compare the application (client) ID and directory (tenant) ID against the app registration's Overview page — both must come from the SAME registration.",
          owner: ENTRA_OWNER,
        },
      };
    case "90002":
      return {
        detail:
          "Microsoft Entra could not find the directory (tenant) ID at all.",
        fix: {
          summary: "The tenant ID is almost certainly a typo.",
          setting:
            "Copy the directory (tenant) ID from the app registration's Overview page and re-save the stored probe credential.",
          owner: ENTRA_OWNER,
        },
      };
    case "7000112":
      return {
        detail:
          "Microsoft Entra refused to issue a token: the application is disabled in the tenant.",
        fix: {
          summary: "The app registration (or its service principal) is disabled.",
          setting:
            "Re-enable the application in Microsoft Entra admin center → Enterprise applications, or use an enabled registration.",
          owner: ENTRA_OWNER,
        },
      };
    case "65001":
      return {
        detail:
          "Microsoft Entra refused to issue a token: the service principal has no admin consent for the requested scope.",
        fix: {
          summary: "Admin consent has not been granted.",
          setting:
            "Grant admin consent on the app registration's API permissions page.",
          owner: ENTRA_OWNER,
        },
      };
    default:
      return {
        detail: `Microsoft Entra refused to issue a token (code AADSTS${num}).`,
        fix: {
          summary:
            "The tenant ID + client ID + client secret triplet was rejected by Entra.",
          setting: `Look up AADSTS${num} with the identity team — all three values must belong to the same enabled app registration.`,
          owner: ENTRA_OWNER,
        },
      };
  }
}

/** TLS slice when the failure provably happened AFTER transport came up. */
function tlsImpliedPass(kind: QvdUpstreamKind): StageSlice {
  if (kind === "oracle") {
    return skipped(
      "Oracle's driver negotiates its own transport security (TCPS / native encryption) — not separately verified by this ladder.",
    );
  }
  return pass(
    "Transport negotiated inside the driver handshake — the failure happened at a later stage.",
  );
}

function authFailFix(kind: QvdUpstreamKind): { detail: string; fix: PreflightFix } {
  if (kind === "fabric_warehouse") {
    return {
      detail:
        "The warehouse refused the sign-in even though the connection reached it — Entra issued a token, but Fabric rejected the principal.",
      fix: {
        summary:
          "The service principal is not allowed into Fabric, or has no role on the workspace.",
        setting:
          'Ask the Fabric admin to enable the tenant setting "Service principals can use Fabric APIs" (Fabric admin portal → Tenant settings → Developer settings), and grant the principal at least the Viewer role on the workspace (Workspace → Manage access → Add people or groups).',
        owner: "Fabric tenant admin (tenant setting) + workspace admin (role).",
      },
    };
  }
  const kindLabel = preflightKindLabel(kind);
  return {
    detail: `${kindLabel} rejected the stored login.`,
    fix: {
      summary:
        "Wrong username or password, or the login is disabled / lacks permission to connect.",
      setting:
        "Verify the read-only probe login with the DBA and re-save it on the Probe credentials tab. It needs permission to connect and to SELECT from the probed object.",
      owner: "DBA.",
    },
  };
}

function wrongDatabaseFix(
  kind: QvdUpstreamKind,
): { fix: PreflightFix } {
  if (kind === "fabric_warehouse") {
    return {
      fix: {
        summary:
          "Signed in, but the warehouse name is wrong — the warehouse becomes this entry's database field.",
        setting:
          "Open the workspace in the Fabric portal and copy the exact warehouse name into the entry's database field.",
        owner: "Registry admin (edits the entry); workspace admin (owns the name).",
      },
    };
  }
  return {
    fix: {
      summary:
        "Signed in, but the database named on the entry does not exist on that server (or the login cannot open it).",
      setting:
        "Confirm the database name with the DBA and edit the registry entry to match.",
      owner: "Registry admin + DBA.",
    },
  };
}

/**
 * Classify ONE credentialed driver attempt into the tls/auth/query stages.
 * Input `res.error` is raw driver text — output NEVER carries it forward,
 * only bare codes plus our own wording.
 */
export function classifyDriverOutcome(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
  creds: CredFlags | null,
  res: {
    supported: boolean;
    ok?: boolean;
    tableMissing?: boolean;
    error?: string;
    detail?: string;
  },
): DriverSlices {
  const target = describePreflightTarget(kind, cfg);

  if (!res.supported) {
    const slice = notSupported(
      "The probe driver for this kind could not be loaded on the app server, so sign-in can't be tested from here.",
      {
        summary: "The bundled database driver failed to load.",
        setting:
          "Reinstall the app dependencies (npm install) on the app server, or check the server logs for the driver load error.",
        owner: "App server admin.",
      },
    );
    return { tls: slice, auth: slice, query: slice };
  }

  if (res.ok) {
    // TLS nuance: never over-claim certificate validation.
    let tls: StageSlice;
    if (kind === "oracle") {
      tls = tlsImpliedPass(kind);
    } else if (res.detail && res.detail.includes("plaintext allowed by stored credential")) {
      tls = skipped(
        "No TLS — the server offers none and the stored credential explicitly allows unencrypted connections. Data crosses the network in plaintext.",
      );
    } else if (
      (res.detail && res.detail.includes("unverified certificate")) ||
      (kind === "sql_server" && creds?.trustServerCertificate)
    ) {
      tls = pass(
        'Encrypted channel established — certificate NOT validated ("trust server certificate" is enabled on the stored credential).',
      );
    } else if (kind === "fabric_warehouse") {
      tls = pass(
        "Encrypted channel established and the Microsoft-issued certificate validated.",
      );
    } else {
      tls = pass(
        "Encrypted channel established and the server certificate validated (negotiated inside the driver handshake).",
      );
    }
    return {
      tls,
      auth: pass(
        kind === "fabric_warehouse"
          ? "Microsoft Entra issued a token for the service principal and the warehouse accepted the sign-in."
          : "The stored read-only login signed in successfully.",
      ),
      query: pass(`Zero-row probe returned — ${target} exists and is readable.`),
    };
  }

  const err = res.error ?? "";
  const code = extractErrorCode(err);

  // Object missing (probe verified sign-in, target gone). Oracle's
  // ORA-12154 arrives at CONNECT time — the alias didn't resolve, so
  // sign-in was NOT proven there.
  if (res.tableMissing) {
    const oracleTnsResolve = kind === "oracle" && /ORA-12154/.test(err);
    if (oracleTnsResolve) {
      return {
        tls: skipped("Not reached — the Oracle TNS alias did not resolve."),
        auth: skipped("Not reached — the Oracle TNS alias did not resolve."),
        query: fail(
          `The TNS alias could not be resolved — it is missing from tnsnames.ora on the app server, or misspelled on the entry.`,
          code ?? "ORA-12154",
          {
            summary: "The Oracle connect alias does not resolve on this machine.",
            setting:
              "Check the alias spelling on the entry, or switch the entry to host + service name (Easy Connect) so no tnsnames.ora is needed.",
            owner: "Registry admin + DBA.",
          },
        ),
      };
    }
    return {
      tls: tlsImpliedPass(kind),
      auth: pass(
        kind === "fabric_warehouse"
          ? "Microsoft Entra issued a token and the warehouse accepted the sign-in."
          : "The stored read-only login signed in successfully.",
      ),
      query: fail(
        `The sign-in worked, but ${target} was not found — renamed, dropped, or the wrong database/schema is configured.`,
        code,
        {
          summary: "The probed object no longer exists under that name.",
          setting:
            "Confirm the object name with the DBA (or workspace admin) and update the registry entry — or accept a pending rebind suggestion if one appeared.",
          owner: "Registry admin + DBA.",
        },
      ),
    };
  }

  // 1) Entra token rejections — BEFORE any warehouse connection exists.
  const aadsts = /AADSTS(\d+)/.exec(err);
  if (aadsts) {
    const mapped = aadstsFix(aadsts[1]);
    return {
      tls: skipped(
        "Not reached — the Microsoft Entra token request failed before the warehouse connection started.",
      ),
      auth: fail(mapped.detail, `AADSTS${aadsts[1]}`, mapped.fix),
      query: notReached("sign-in"),
    };
  }

  // 2) Stored Fabric credential missing its tenant ID.
  if (/missing tenantId/i.test(err)) {
    return {
      tls: skipped(
        "Not reached — the sign-in could not start because the stored credential is incomplete.",
      ),
      auth: fail(
        "The stored credential is missing the directory (tenant) ID — Entra service-principal sign-in needs the tenant ID + client ID + client secret triplet.",
        "MISSING_TENANT_ID",
        {
          summary: "The stored probe credential is incomplete.",
          setting:
            "Re-save the credential on the Probe credentials tab with all three values (directory/tenant ID, application/client ID, client secret).",
          owner: "Registry admin.",
        },
      ),
      query: notReached("sign-in"),
    };
  }

  // 3) Certificate / TLS handshake failures (mysql2 wraps cert errors as
  //    HANDSHAKE_SSL_ERROR — classify by message, not just code).
  if (
    /DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID|HANDSHAKE_SSL_ERROR/.test(
      err,
    ) ||
    /certificate/i.test(err)
  ) {
    if (kind === "fabric_warehouse") {
      return {
        tls: fail(
          "The encrypted handshake failed certificate checks. Fabric presents Microsoft-issued certificates, so this almost always means a TLS-inspection proxy is intercepting the connection.",
          code,
          {
            summary: "An inline proxy is re-signing Fabric's TLS traffic.",
            setting: `Ask the network team to exempt ${FABRIC_HOST_SUFFIX} from TLS inspection. Certificate validation can never be skipped for Fabric connections.`,
            owner: "Network/proxy team.",
          },
        ),
        auth: notReached("TLS"),
        query: notReached("TLS"),
      };
    }
    return {
      tls: fail(
        "The server presented a certificate this host does not trust, so the encrypted handshake was refused.",
        code,
        {
          summary: "The database's certificate chain is not trusted by the app server.",
          setting:
            'Install the issuing CA on the app server — or, if the server intentionally uses a self-signed certificate, enable "trust server certificate" on the stored probe credential.',
          owner: "PKI/security team or DBA.",
        },
      ),
      auth: notReached("TLS"),
      query: notReached("TLS"),
    };
  }

  // 4) Server offers no TLS at all (fail-closed default).
  if (err.startsWith("tls_unavailable")) {
    return {
      tls: fail(
        "The server does not offer TLS, and unencrypted connections are off by default.",
        "tls_unavailable",
        {
          summary: "The database has no TLS configured.",
          setting:
            'Enable TLS on the database server — or, if unencrypted transport is acceptable for this host, enable "Allow unencrypted connection" on the stored probe credential.',
          owner: "DBA.",
        },
      ),
      auth: notReached("TLS"),
      query: notReached("TLS"),
    };
  }

  // 5) Wrong database/warehouse — MUST run before the login-failed check:
  //    SQL Server 4060 text contains the words "login failed".
  if (
    /cannot open database/i.test(err) ||
    /^4060\b/.test(err) ||
    /database "[^"]+" does not exist/i.test(err) ||
    /^3D000\b/.test(err) ||
    /unknown database/i.test(err) ||
    /ORA-1251[45]/.test(err)
  ) {
    const { fix } = wrongDatabaseFix(kind);
    return {
      tls: tlsImpliedPass(kind),
      auth: pass(
        kind === "fabric_warehouse"
          ? "Microsoft Entra issued a token and the endpoint accepted the sign-in."
          : "The credential itself was accepted — the failure is about the database name.",
      ),
      query: fail(
        kind === "fabric_warehouse"
          ? "Signed in, but the warehouse (database) named on this entry was not found on the endpoint."
          : "Signed in, but the database named on this entry was not found on that server.",
        code,
        fix,
      ),
    };
  }

  // 6) Login rejected.
  if (
    /^ELOGIN\b/.test(err) ||
    /login failed/i.test(err) ||
    /^28P01\b|^28000\b/.test(err) ||
    /password authentication failed/i.test(err) ||
    /^1045\b/.test(err) ||
    /ER_ACCESS_DENIED/i.test(err) ||
    /ORA-01017/.test(err)
  ) {
    const mapped = authFailFix(kind);
    return {
      tls: tlsImpliedPass(kind),
      auth: fail(mapped.detail, code, mapped.fix),
      query: notReached("sign-in"),
    };
  }

  // 7) Oracle entry config incomplete (mirrors the /test endpoint's
  //    "unverifiable" semantics — not a network failure).
  if (/oracle probe needs/i.test(err)) {
    return {
      tls: skipped("Not reached — the entry has no usable Oracle connect target."),
      auth: notSupported(
        "The entry is missing a service name (Easy Connect) or TNS alias, so the Oracle driver cannot form a connect string.",
        {
          summary: "The registry entry's Oracle target is incomplete.",
          setting:
            "Edit the entry: set Service name (with the server field) or a TNS alias.",
          owner: "Registry admin.",
        },
      ),
      query: skipped("Not reached — the entry has no usable Oracle connect target."),
    };
  }

  // 8) Dropped mid-handshake / mid-session after the port itself opened.
  if (
    /timed out|timeout/i.test(err) ||
    /^(ESOCKET|ECONNRESET|ECONNCLOSED|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)\b/.test(err)
  ) {
    return {
      tls: fail(
        "The connection was dropped after the TCP port opened but before sign-in completed — an inline proxy, unstable network, or an overloaded server can cause this.",
        code,
        {
          summary: "Something between the app server and the endpoint cut the session.",
          setting:
            "Re-run preflight. If it persists, ask the network team whether an inline device (proxy/IPS) interferes on this port.",
          owner: "Network team.",
        },
      ),
      auth: notReached("TLS"),
      query: notReached("TLS"),
    };
  }

  // 9) Honest fallback — earliest unproven stage, no guessed fix.
  return {
    tls: fail(
      `The driver attempt failed after the TCP port opened, for a reason this checker could not classify${code ? ` (code ${code})` : ""}.`,
      code,
      {
        summary: "Unclassified driver failure.",
        setting:
          "Re-run preflight to rule out a transient problem, then escalate the code above to the DBA/network team together with this report.",
        owner: "DBA + network team.",
      },
    ),
    auth: notReached("TLS"),
    query: notReached("TLS"),
  };
}

// ---------------------------------------------------------------------------
// Overall five-word status derivation
// ---------------------------------------------------------------------------

export function deriveOverall(stages: PreflightStage[]): ConnectionStatusDisplay {
  const byId = new Map<PreflightStageId, PreflightStage>();
  stages.forEach((s) => byId.set(s.stage, s));
  const dns = byId.get("dns");
  const tcp = byId.get("tcp");
  const tls = byId.get("tls");
  const auth = byId.get("auth");
  const query = byId.get("query");

  if (stages.every((s) => s.status === "not_supported")) {
    return classifyConnectionStatus("not_supported", "none");
  }
  if (dns?.status === "fail" || tcp?.status === "fail") {
    return classifyConnectionStatus("unreachable", "none");
  }
  if (query?.status === "pass") {
    return classifyConnectionStatus("ok", "signed_in");
  }
  if (query?.status === "fail") {
    // Sign-in was proven (or the object/alias is gone) — same pairing the
    // drift probe emits for a missing target.
    return classifyConnectionStatus("table_missing", "signed_in");
  }
  if (tls?.status === "fail" || auth?.status === "fail") {
    return classifyConnectionStatus("error", "none");
  }
  // Sign-in stages skipped or unverifiable — reachability is all we proved.
  if (tcp?.status === "pass") {
    return classifyConnectionStatus("ok", "reachability_only");
  }
  // Nothing proven at all (e.g. TNS-only entry without credentials).
  return classifyConnectionStatus(null, null);
}

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

async function lookupWithTimeout(
  host: string,
  timeoutMs: number,
  impl: DnsLookupFn,
): Promise<Array<{ address: string; family: number }>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      impl(host),
      new Promise<never>((_, rejectP) => {
        timer = setTimeout(
          () =>
            rejectP(
              Object.assign(new Error(`DNS lookup timed out after ${timeoutMs}ms`), {
                code: "DNS_TIMEOUT",
              }),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Everything except the route-supplied environment block. */
export type PreflightRunResult = Omit<PreflightReport, "environment">;

export async function runConnectionPreflight(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
  deps: PreflightDeps = {},
): Promise<PreflightRunResult> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const dnsLookup = deps.dnsLookup ?? ((h: string) => dnsLookupReal(h, { all: true }));
  const tcpProbe = deps.tcpProbe ?? defaultTcpProbe;
  const timeouts = { ...DEFAULT_TIMEOUTS, ...(deps.timeouts ?? {}) };
  const kindLabel = preflightKindLabel(kind);
  const targetDescription = describePreflightTarget(kind, cfg);

  const finish = (
    stages: PreflightStage[],
    target: { host: string | null; port: number | null },
    credential: { stored: boolean; fingerprint: string | null },
  ): PreflightRunResult => ({
    startedAt,
    durationMs: Date.now() - t0,
    kind,
    kindLabel,
    target: { ...target, description: targetDescription },
    credential,
    stages,
    overall: deriveOverall(stages),
  });

  // -- Kind gate: the ladder only applies to database endpoints. ----------
  if (!SQL_PREFLIGHT_KINDS.has(kind)) {
    const slice = notSupported(
      `The preflight ladder tests database endpoints. ${kindLabel} entries are checked by the registry's existing Validate run (file/DSN reachability) instead.`,
    );
    const stages: PreflightStage[] = [
      makeStage("dns", slice),
      makeStage("tcp", slice),
      makeStage("tls", slice),
      makeStage("auth", slice),
      makeStage("query", slice),
    ];
    return finish(stages, { host: null, port: null }, { stored: false, fingerprint: null });
  }

  // -- Resolve the connect target. -----------------------------------------
  const defaultPort = PREFLIGHT_DEFAULT_PORTS[kind] ?? 1433;
  const serverRaw = cfg.server?.trim() ?? "";
  const tnsOnly = kind === "oracle" && !serverRaw && !!(cfg.tnsName && cfg.tnsName.trim());

  // Same parser as the registry Validate probe (`parseHostPort`): strips
  // SQL Server `tcp:`/`np:`/`lpc:` prefixes and `\instance` suffixes,
  // accepts `host,port` and `host:port`. The two probes MUST resolve the
  // same connect target, or preflight would flunk entries (host\instance)
  // that Validate reaches.
  const hp = tnsOnly
    ? { host: `tns:${cfg.tnsName!.trim()}`, port: defaultPort }
    : serverRaw
      ? parseHostPort(serverRaw, defaultPort)
      : null;

  if (!hp) {
    const dnsStage = makeStage(
      "dns",
      fail(
        serverRaw
          ? `The server value "${serverRaw}" has no usable host — nothing to resolve.`
          : "The entry has no server configured, so there is no endpoint to check.",
        "CONFIG",
        {
          summary: serverRaw
            ? "The registry entry's server field couldn't be parsed."
            : "The registry entry is missing its server field.",
          setting: "Edit the entry and set the endpoint (host, host:port, or host,port).",
          owner: "Registry admin.",
        },
      ),
    );
    const rest: PreflightStageId[] = ["tcp", "tls", "auth", "query"];
    const stages = [dnsStage, ...rest.map((id) => makeStage(id, notReached("DNS")))];
    return finish(stages, { host: null, port: null }, { stored: false, fingerprint: null });
  }

  const stages: PreflightStage[] = [];

  // -- Stage 1: DNS. --------------------------------------------------------
  if (tnsOnly) {
    stages.push(
      makeStage(
        "dns",
        skipped(
          "TNS alias — the Oracle driver resolves the address from the alias; DNS can't be tested separately here.",
        ),
      ),
    );
  } else if (net.isIP(hp.host)) {
    stages.push(makeStage("dns", pass(`IP literal (${hp.host}) — no DNS lookup needed.`)));
  } else {
    const dt0 = Date.now();
    try {
      const addrs = await lookupWithTimeout(hp.host, timeouts.dnsMs, dnsLookup);
      const first = addrs[0]?.address ?? "?";
      stages.push(
        makeStage(
          "dns",
          pass(
            `Resolved to ${addrs.length} address${addrs.length === 1 ? "" : "es"} (${first}).`,
          ),
          Date.now() - dt0,
        ),
      );
    } catch (err) {
      const codeRaw = (err as { code?: string }).code;
      stages.push(
        makeStage("dns", classifyDnsFailure(kind, hp.host, codeRaw), Date.now() - dt0),
      );
      const rest: PreflightStageId[] = ["tcp", "tls", "auth", "query"];
      rest.forEach((id) => stages.push(makeStage(id, notReached("DNS"))));
      return finish(stages, { host: hp.host, port: hp.port }, { stored: false, fingerprint: null });
    }
  }

  // -- Stage 2: TCP. ----------------------------------------------------------
  if (tnsOnly) {
    stages.push(
      makeStage(
        "tcp",
        skipped(
          "TNS alias — the port is inside the alias definition; TCP can't be tested separately here.",
        ),
      ),
    );
  } else {
    const tt0 = Date.now();
    const tcp = await tcpProbe(hp.host, hp.port, timeouts.tcpMs);
    if (tcp.ok) {
      stages.push(
        makeStage("tcp", pass(`TCP ${hp.port} opened on ${hp.host}.`), Date.now() - tt0),
      );
    } else {
      stages.push(
        makeStage(
          "tcp",
          classifyTcpFailure(kind, hp.host, hp.port, tcp.error),
          Date.now() - tt0,
        ),
      );
      const rest: PreflightStageId[] = ["tls", "auth", "query"];
      rest.forEach((id) => stages.push(makeStage(id, notReached("TCP"))));
      return finish(stages, { host: hp.host, port: hp.port }, { stored: false, fingerprint: null });
    }
  }

  // -- Credentials. -----------------------------------------------------------
  const fingerprint = fingerprintFor(kind, cfg);
  const creds = deps.getCredentials ? await deps.getCredentials(kind, cfg) : null;

  if (!creds) {
    const fix: PreflightFix =
      kind === "fabric_warehouse"
        ? {
            summary: "No stored probe credential for this endpoint.",
            setting:
              "On the Probe credentials tab, store the Entra service principal triplet (directory/tenant ID + application/client ID + client secret) for this endpoint. The principal needs at least Viewer on the workspace.",
            owner: "Registry admin (stores it); Entra admin (creates the principal).",
          }
        : tnsOnly
          ? {
              summary:
                "TNS-only entries have no host fingerprint to key a stored credential.",
              setting:
                "Add server (host:port) + service name to the entry to enable sign-in probes.",
              owner: "Registry admin.",
            }
          : {
              summary: "No stored probe credential for this endpoint.",
              setting:
                "On the Probe credentials tab, store a read-only login for this endpoint.",
              owner: "Registry admin + DBA.",
            };
    const detail = "Skipped — no stored probe credential, so sign-in can't be tested.";
    stages.push(makeStage("tls", skipped(detail, fix)));
    stages.push(makeStage("auth", skipped(detail, fix)));
    stages.push(makeStage("query", skipped(detail, fix)));
    return finish(stages, { host: tnsOnly ? null : hp.host, port: tnsOnly ? null : hp.port }, {
      stored: false,
      fingerprint,
    });
  }

  // -- Stages 3-5: ONE credentialed driver attempt, classified. ---------------
  const d0 = Date.now();
  let res: { supported: boolean; ok?: boolean; tableMissing?: boolean; error?: string; detail?: string };
  if (deps.dbProbe) {
    try {
      res = await deps.dbProbe({
        kind,
        host: hp.host,
        port: hp.port,
        cfg,
        credentials: creds,
        timeoutMs: timeouts.driverMs,
      });
    } catch (err) {
      // Drivers shouldn't throw (they return error strings), but if one
      // does, classify the message the same way — the classifier never
      // copies raw text into the report.
      const e = err as { code?: string; message?: string };
      res = {
        supported: true,
        ok: false,
        error: `${e.code ?? "probe_threw"}: ${e.message ?? "driver attempt failed"}`,
      };
    }
  } else {
    res = { supported: false };
  }
  const driverMs = Date.now() - d0;

  // GetCredentialsFn's wire type only declares user/password/database/
  // tenantId; the stored ProbeCredential may also carry the per-credential
  // TLS opt-ins — read them defensively for TLS-stage wording.
  const credFlags = creds as {
    trustServerCertificate?: boolean;
    allowPlaintext?: boolean;
  };
  const slices = classifyDriverOutcome(
    kind,
    cfg,
    {
      trustServerCertificate: credFlags.trustServerCertificate,
      allowPlaintext: credFlags.allowPlaintext,
    },
    res,
  );

  // Attribute the single attempt's duration to its outcome stage.
  const order: Array<{ id: PreflightStageId; slice: StageSlice }> = [
    { id: "tls", slice: slices.tls },
    { id: "auth", slice: slices.auth },
    { id: "query", slice: slices.query },
  ];
  const outcome =
    order.find((o) => o.slice.status === "fail") ??
    order.find((o) => o.slice.status === "not_supported") ??
    order[order.length - 1];
  order.forEach((o) =>
    stages.push(makeStage(o.id, o.slice, o.id === outcome.id ? driverMs : 0)),
  );

  return finish(stages, { host: tnsOnly ? null : hp.host, port: tnsOnly ? null : hp.port }, {
    stored: true,
    fingerprint,
  });
}
