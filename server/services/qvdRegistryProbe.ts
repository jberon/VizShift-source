/**
 * Drift detector for the QVD source registry.
 *
 * After a few months in production, an upstream table can be renamed or a
 * NAS share can move and every QVD-pattern that points at it will silently
 * emit Power Query M against a target that no longer exists — the failure
 * only surfaces when an analyst opens the PBIX. The "Validate registry"
 * admin action probes each registry entry's upstream and reports a status
 * per row so admins can catch the drift before it reaches users.
 *
 * Probe strategy is deliberately credential-free — the registry doesn't
 * store upstream secrets (Power Query inherits the analyst's PBI Desktop
 * credentials at refresh time), so the server has nothing to authenticate
 * with. We probe what we can without credentials:
 *
 *   - sql_server / postgres / mysql / oracle (with `server`): TCP connect
 *     to host:port. Catches "host is gone" and "firewall changed" — the
 *     two most common drift modes — without needing a DB login. Status is
 *     `ok` (port reachable) or `unreachable`. The message notes that
 *     table-existence is not verified.
 *   - fabric_warehouse: with a stored Entra service principal (tenant ID
 *     + client ID + client secret) the probe signs in over TDS exactly
 *     like the SQL Server path and runs the same `SELECT TOP 0`;
 *     without one it falls back to TCP reachability of the workspace
 *     SQL endpoint, with a note that sign-in was not verified.
 *   - parquet / csv: `fs.access` on `filePath`. Status is `ok` or
 *     `table_missing` (file gone) or `unreachable` (permission denied).
 *   - rest: TCP connect to the URL's host on its scheme port (443/80 or
 *     the explicit port). Deliberately NOT a real HTTP GET — header
 *     values are never stored, so an authenticated feed would 401 and
 *     read as broken when a refresh with real credentials would work
 *     fine; and a 200 would over-claim without verifying the response
 *     shape. Reachability only, and the message says so.
 *   - oracle (TNS-only without stored creds) / odbc: `not_supported` — TNS-only with credentials uses `oracledb` thin mode (Task #63); TNS without creds still needs the
 *     Oracle client, ODBC needs the configured driver, neither of which
 *     ship in this build.
 *
 * Probes run with a hard timeout (default 3s) so a slow/dead host can't
 * stall the whole validate batch; the route runs them with a small
 * concurrency cap so we don't fan out 500 sockets at once on a big
 * registry.
 */
import { promises as fs } from "fs";
import * as net from "net";
import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";

// Task #413: the status/verification unions are canonically defined in
// shared/connectionStatus.ts — the single source for the five-word
// display vocabulary (Not tested / Reachable only / Signed in / Failed /
// Not supported). Imported and re-exported here so every existing
// `from "./qvdRegistryProbe"` import keeps working.
import type {
  ProbeStatus,
  ProbeVerification,
} from "@shared/connectionStatus";
import { fabricSignInBlocker } from "@shared/fabricProbeAuth";
export type { ProbeStatus, ProbeVerification };

/**
 * Structured record of HOW MUCH the probe actually proved (Task #399).
 * Before this field existed the verified-vs-TCP-only distinction lived
 * only in message prose, which downstream aggregation would have had to
 * regex — a fabrication risk. Semantics:
 *
 *   - `signed_in`         — the credentialed DB driver authenticated with
 *                           the stored read-only login (also set on
 *                           `table_missing`: the sign-in itself succeeded,
 *                           the target is gone).
 *   - `file_accessible`   — fs.access succeeded from the app server's
 *                           filesystem view (a caveat, not a full proof of
 *                           what the gateway machine will see).
 *   - `reachability_only` — only a TCP connect succeeded; sign-in was NOT
 *                           verified.
 *   - `none`              — nothing was verified (unreachable / error /
 *                           not_supported).
 *
 * The field is optional so existing constructors keep compiling; consumers
 * MUST treat an absent value as `none` — the fail-toward-unverified
 * direction. Only the credentialed-driver and filesystem paths may claim
 * more than reachability. (Union now lives in shared/connectionStatus.ts;
 * see the re-export at the top of this file.)
 */

export interface ProbeResult {
  status: ProbeStatus;
  message: string;
  durationMs: number;
  verification?: ProbeVerification;
}

export interface ProbeOptions {
  /** Hard timeout per probe. Default 3000ms. */
  timeoutMs?: number;
  /** Injectable for tests — replace the TCP probe. */
  tcpProbe?: TcpProbeFn;
  /** Injectable for tests — replace the filesystem probe. */
  fsProbe?: FsProbeFn;
  /**
   * Task #38: optional credential-aware DB probe. When set, DB-kind
   * probes call this first; if it returns `supported: false`, the probe
   * falls back to TCP. The injectable shape lets tests substitute a
   * fake driver without spinning up a real SQL Server.
   */
  dbProbe?: DbProbeFn;
  /**
   * Task #38: optional credential lookup. Returns the stored read-only
   * login for the entry, or `null` when none is configured. When `null`
   * the probe uses TCP only (the legacy credential-free path).
   */
  getCredentials?: GetCredentialsFn;
}

export type TcpProbeFn = (
  host: string,
  port: number,
  timeoutMs: number,
) => Promise<{ ok: boolean; error?: string }>;

export type FsProbeFn = (
  filePath: string,
) => Promise<{ exists: boolean; error?: string }>;

export interface DbProbeInput {
  kind: QvdUpstreamKind;
  host: string;
  port: number;
  cfg: QvdUpstreamConfig;
  credentials: {
    user: string;
    password: string;
    database?: string;
    tenantId?: string;
    /** Fabric only (Task #418): sign-in mode; absent = client_secret. */
    authMode?: string;
    /** Fabric certificate mode: PEM bundle (certificate + private key). */
    certificatePem?: string;
  };
  timeoutMs: number;
}

export type DbProbeFn = (
  input: DbProbeInput,
) =>
  | Promise<{ supported: boolean; ok?: boolean; tableMissing?: boolean; error?: string; detail?: string }>
  | { supported: false };

export type GetCredentialsFn = (
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
) => Promise<{
  user: string;
  password: string;
  database?: string;
  tenantId?: string;
  authMode?: string;
  certificatePem?: string;
} | null>;

const DEFAULT_PORTS: Partial<Record<QvdUpstreamKind, number>> = {
  sql_server: 1433,
  postgres: 5432,
  mysql: 3306,
  oracle: 1521,
  fabric_warehouse: 1433, // workspace SQL endpoint — same TDS port
};

/**
 * Parse the registry's `server` field into host + port. Accepts:
 *   - `host`              → port = default
 *   - `host,1433`         → SQL Server style
 *   - `host:5432`         → URL-ish style
 *   - `tcp:host,1433`     → SQL Server "tcp:" prefix
 */
export function parseHostPort(
  server: string,
  defaultPort: number,
): { host: string; port: number } | null {
  if (!server) return null;
  let s = server.trim();
  if (!s) return null;
  // Strip SQL Server "tcp:" / "np:" / "lpc:" protocol prefixes.
  s = s.replace(/^(tcp|np|lpc):/i, "");
  // SQL Server `host\instance` — instance name doesn't carry a port,
  // probe the host on the default port.
  const slashIdx = s.indexOf("\\");
  if (slashIdx !== -1) s = s.slice(0, slashIdx);
  let host = s;
  let port = defaultPort;
  // host,port (SQL Server) — preferred when both forms present.
  const commaIdx = s.lastIndexOf(",");
  if (commaIdx !== -1) {
    host = s.slice(0, commaIdx).trim();
    const p = Number(s.slice(commaIdx + 1).trim());
    if (Number.isFinite(p) && p > 0 && p < 65536) port = p;
  } else {
    const colonIdx = s.lastIndexOf(":");
    // Avoid mistaking an IPv6 literal for host:port. IPv6 literals must
    // be wrapped in `[...]` to be unambiguous; bare ones are out of
    // scope for now.
    if (colonIdx !== -1 && !s.startsWith("[")) {
      const candidate = Number(s.slice(colonIdx + 1).trim());
      if (Number.isFinite(candidate) && candidate > 0 && candidate < 65536) {
        host = s.slice(0, colonIdx).trim();
        port = candidate;
      }
    }
  }
  if (!host) return null;
  return { host, port };
}

/** Real-socket TCP probe. Resolves once with a single outcome — never throws. */
export const defaultTcpProbe: TcpProbeFn = (host, port, timeoutMs) =>
  new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (r: { ok: boolean; error?: string }) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
      resolve(r);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish({ ok: true }));
    sock.once("error", (err) =>
      finish({ ok: false, error: (err as Error).message }),
    );
    sock.once("timeout", () =>
      finish({ ok: false, error: `timeout after ${timeoutMs}ms` }),
    );
    try {
      sock.connect(port, host);
    } catch (err) {
      finish({ ok: false, error: (err as Error).message });
    }
  });

/** Real `fs.access` probe — distinguishes "missing" from "permission denied". */
export const defaultFsProbe: FsProbeFn = async (filePath) => {
  try {
    await fs.access(filePath);
    return { exists: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "";
    return { exists: false, error: code || (err as Error).message };
  }
};

/**
 * Run the credential-aware probe for a DB-kind entry. When credentials
 * are configured AND `opts.dbProbe` reports the kind as supported, the
 * outcome is reported directly (`ok` / `table_missing` / `unreachable`)
 * with `(verified)` in the message. Otherwise — no creds, no dbProbe,
 * or the driver bowed out with `supported:false` — falls back to TCP
 * with the legacy "table existence not verified" wording.
 */
async function probeDbKind(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
  hp: { host: string; port: number },
  opts: ProbeOptions,
  timeoutMs: number,
  tcp: TcpProbeFn,
): Promise<Pick<ProbeResult, "status" | "message" | "verification">> {
  let creds: Awaited<ReturnType<GetCredentialsFn>> = null;
  if (opts.getCredentials) {
    try {
      creds = await opts.getCredentials(kind, cfg);
    } catch {
      creds = null;
    }
  }
  // Fabric sign-in is Entra-only: a stored credential that is
  // structurally incomplete for its mode (missing tenant ID, missing
  // certificate PEM) can never authenticate, so don't hand it to the
  // driver — fall through to TCP with an actionable note instead of a
  // guaranteed AADSTS failure that would read like upstream drift.
  // `default_azure` mode never blocks here (the host identity supplies
  // everything at token time). Task #418 — shared blocker keeps this
  // gate in lock-step with the PUT/test/carry-over guards.
  const fabricBlocker =
    kind === "fabric_warehouse" && creds ? fabricSignInBlocker(creds) : null;
  if (creds && opts.dbProbe && !fabricBlocker) {
    const dbResult = await opts.dbProbe({
      kind,
      host: hp.host,
      port: hp.port,
      cfg,
      credentials: creds,
      timeoutMs,
    });
    if (dbResult.supported) {
      const r = dbResult as { supported: true; ok?: boolean; tableMissing?: boolean; error?: string; detail?: string };
      const target = describeDbTarget(cfg);
      if (r.ok) {
        return {
          status: "ok",
          message: `${hp.host}:${hp.port} ${target} verified${r.detail ? ` (${r.detail})` : ""}`,
          verification: "signed_in",
        };
      }
      if (r.tableMissing) {
        return {
          status: "table_missing",
          message: `${hp.host}:${hp.port} ${target} ${r.error ?? "not found"}`,
          // The login itself succeeded — the driver got far enough to
          // learn the target is missing. Status still reads as a failure.
          verification: "signed_in",
        };
      }
      return {
        status: "unreachable",
        message: `${hp.host}:${hp.port} ${r.error ?? "DB probe failed"}`,
        verification: "none",
      };
    }
    // supported:false → fall through to TCP fallback below.
  }
  const r = await tcp(hp.host, hp.port, timeoutMs);
  if (r.ok) {
    let note: string;
    if (kind === "fabric_warehouse") {
      // Entra-specific wording: "analyst credentials" would be wrong here,
      // and an incomplete stored credential needs an actionable fix-it
      // message naming exactly what's missing (tenant ID / certificate).
      note = fabricBlocker
        ? `sign-in not verified — ${fabricBlocker.message}`
        : creds
          ? "sign-in not verified — probe driver unavailable for this kind"
          : "sign-in not verified — store Entra credentials (client secret, certificate, or managed identity) for a full sign-in check";
    } else {
      note = creds
        ? "table existence not verified — DB probe driver unavailable for this kind"
        : "table existence not verified — Power Query uses analyst credentials at refresh time";
    }
    return {
      status: "ok",
      message: `${hp.host}:${hp.port} reachable (${note})`,
      verification: "reachability_only",
    };
  }
  return {
    status: "unreachable",
    message: `${hp.host}:${hp.port} ${r.error ?? "connection failed"}`,
    verification: "none",
  };
}

function describeDbTarget(cfg: QvdUpstreamConfig): string {
  const parts: string[] = [];
  if (cfg.database) parts.push(cfg.database);
  if (cfg.schema) parts.push(cfg.schema);
  if (cfg.table) parts.push(cfg.table);
  if (parts.length) return parts.join(".");
  if (cfg.query) return "query";
  return "(no table configured)";
}

/** Probe a single registry entry. Always resolves — never throws. */
export async function probeUpstream(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
  opts: ProbeOptions = {},
): Promise<ProbeResult> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  const tcp = opts.tcpProbe ?? defaultTcpProbe;
  const fsP = opts.fsProbe ?? defaultFsProbe;
  const started = Date.now();

  try {
    switch (kind) {
      case "sql_server":
      case "postgres":
      case "mysql":
      case "fabric_warehouse": {
        if (!cfg.server) {
          return done(started, {
            status: "error",
            message: `${kind} entry has no server configured`,
          });
        }
        const hp = parseHostPort(cfg.server, DEFAULT_PORTS[kind]!);
        if (!hp) {
          return done(started, {
            status: "error",
            message: `Could not parse server '${cfg.server}'`,
          });
        }
        return done(started, await probeDbKind(kind, cfg, hp, opts, timeoutMs, tcp));
      }
      case "oracle": {
        // Task #63: oracledb thin-mode supports TNS-only entries — the
        // driver resolves either an Easy Connect string or a TNS alias /
        // full descriptor without an Instant Client. When credentials +
        // a credentialed dbProbe are configured, route TNS-only entries
        // through `probeDbKind` with a synthetic host:port so the
        // probe can connect via the cfg.tnsName. Without credentials,
        // there's nothing to authenticate with, so we still report
        // not_supported (same as before Task #63).
        if (cfg.tnsName && !cfg.server) {
          // TNS-only path needs creds + dbProbe — there's no host:port
          // to TCP-probe. Without either, fall back to not_supported.
          let creds: { user: string; password: string; database?: string } | null = null;
          if (opts.getCredentials) {
            try {
              creds = await opts.getCredentials(kind, cfg);
            } catch {
              creds = null;
            }
          }
          if (!creds || !opts.dbProbe) {
            return done(started, {
              status: "not_supported",
              message:
                "TNS-only oracle entries need stored probe credentials to verify (Task #63); add a probe credential keyed at oracle:tns:<tnsName>:0",
            });
          }
          // Synthetic host carries the TNS alias for log messages; the
          // actual connect string comes from cfg.tnsName inside the dbProbe.
          const synthetic = { host: `tns:${cfg.tnsName}`, port: DEFAULT_PORTS.oracle! };
          const dbResult = await opts.dbProbe({
            kind,
            host: synthetic.host,
            port: synthetic.port,
            cfg,
            credentials: creds,
            timeoutMs,
          });
          if (!dbResult.supported) {
            return done(started, {
              status: "not_supported",
              message: "TNS-only oracle entries need the oracledb driver; install `oracledb` to enable",
            });
          }
          const r = dbResult as { supported: true; ok?: boolean; tableMissing?: boolean; error?: string; detail?: string };
          const target = describeDbTarget(cfg);
          if (r.ok) {
            return done(started, {
              status: "ok",
              message: `tns:${cfg.tnsName} ${target} verified${r.detail ? ` (${r.detail})` : ""}`,
              verification: "signed_in",
            });
          }
          if (r.tableMissing) {
            return done(started, {
              status: "table_missing",
              message: `tns:${cfg.tnsName} ${target} ${r.error ?? "not found"}`,
              verification: "signed_in",
            });
          }
          return done(started, {
            status: "unreachable",
            message: `tns:${cfg.tnsName} ${r.error ?? "DB probe failed"}`,
          });
        }
        if (!cfg.server) {
          return done(started, {
            status: "error",
            message: "oracle entry has no server or tnsName",
          });
        }
        const hp = parseHostPort(cfg.server, DEFAULT_PORTS.oracle!);
        if (!hp) {
          return done(started, {
            status: "error",
            message: `Could not parse server '${cfg.server}'`,
          });
        }
        return done(started, await probeDbKind(kind, cfg, hp, opts, timeoutMs, tcp));
      }
      case "odbc":
        return done(started, {
          status: "not_supported",
          message: `ODBC DSN '${cfg.dsn ?? "?"}' cannot be probed without the configured driver; verify the upstream manually`,
        });
      case "rest": {
        // Task #468 — reachability only, honestly labeled. No HTTP request
        // is made: without stored header values an authenticated feed would
        // 401 (a fake "broken" verdict), and a 200 would over-claim health
        // without checking the payload shape Power Query actually needs.
        if (!cfg.url) {
          return done(started, {
            status: "error",
            message: "rest entry has no url configured",
          });
        }
        let parsed: URL;
        try {
          parsed = new URL(cfg.url);
        } catch {
          return done(started, {
            status: "error",
            message: `Could not parse url '${cfg.url}'`,
          });
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          return done(started, {
            status: "error",
            message: "rest url must use http:// or https://",
          });
        }
        const port = parsed.port
          ? Number(parsed.port)
          : parsed.protocol === "https:"
            ? 443
            : 80;
        const r = await tcp(parsed.hostname, port, timeoutMs);
        if (r.ok) {
          return done(started, {
            status: "ok",
            message: `${parsed.hostname}:${port} reachable (HTTP response and sign-in not verified — the probe checks TCP reachability only; Power BI authenticates at refresh time)`,
            verification: "reachability_only",
          });
        }
        return done(started, {
          status: "unreachable",
          message: `${parsed.hostname}:${port} ${r.error ?? "connection failed"}`,
        });
      }
      case "parquet":
      case "csv": {
        if (!cfg.filePath) {
          return done(started, {
            status: "error",
            message: `${kind} entry has no filePath configured`,
          });
        }
        const r = await fsP(cfg.filePath);
        if (r.exists) {
          return done(started, {
            status: "ok",
            message: `${cfg.filePath} accessible`,
            verification: "file_accessible",
          });
        }
        if (r.error === "ENOENT") {
          return done(started, {
            status: "table_missing",
            message: `${cfg.filePath} not found`,
          });
        }
        return done(started, {
          status: "unreachable",
          message: `${cfg.filePath} ${r.error ?? "not accessible"}`,
        });
      }
    }
  } catch (err) {
    return done(started, {
      status: "error",
      message: `probe threw: ${(err as Error).message}`,
    });
  }
  // Exhaustive switch — TS already enforces this, belt for runtime safety.
  return done(started, { status: "error", message: `unknown upstream kind: ${kind}` });
}

function done(
  started: number,
  partial: Pick<ProbeResult, "status" | "message"> & {
    verification?: ProbeVerification;
  },
): ProbeResult {
  // Default is deliberately `none` — a path that forgets to claim a
  // verification level can only UNDER-claim, never render as verified.
  return { verification: "none", ...partial, durationMs: Date.now() - started };
}

/**
 * Run probes for many entries with a small concurrency cap so a
 * thousand-row registry doesn't open a thousand sockets at once. Order of
 * the returned array matches the input order.
 */
export async function probeRegistry<
  T extends { id: string; upstreamKind: QvdUpstreamKind; upstreamConfig: QvdUpstreamConfig },
>(
  entries: T[],
  opts: ProbeOptions & { concurrency?: number } = {},
): Promise<Array<ProbeResult & { id: string }>> {
  const concurrency = Math.max(1, opts.concurrency ?? 8);
  const results: Array<ProbeResult & { id: string }> = new Array(entries.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= entries.length) return;
      const e = entries[i];
      const r = await probeUpstream(e.upstreamKind, e.upstreamConfig, opts);
      results[i] = { id: e.id, ...r };
    }
  });
  await Promise.all(workers);
  return results;
}
