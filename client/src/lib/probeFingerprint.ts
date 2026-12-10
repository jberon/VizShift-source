/**
 * Probe-credential fingerprint helpers (Task #40, extracted in Task #361
 * so RetargetDialog can reuse them).
 *
 * Mirrors `fingerprintFor` / `parseHostPort` in
 * `server/services/qvdProbeCredentials.ts` + `qvdRegistryProbe.ts` so the
 * UI can derive the same `<kind>:<host>:<port>` key the server stores
 * credentials under, without round-tripping. Keep these in sync if the
 * server-side parsing rules change.
 */
import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";

export const PROBE_DB_KINDS: ReadonlySet<QvdUpstreamKind> = new Set<QvdUpstreamKind>([
  "sql_server",
  "postgres",
  "mysql",
  "oracle",
  "fabric_warehouse", // Entra service-principal probe
  // `rest` deliberately absent (Task #468): header values are never
  // stored, so there is no stored sign-in to fingerprint or carry over.
]);

export const PROBE_DEFAULT_PORTS: Partial<Record<QvdUpstreamKind, number>> = {
  sql_server: 1433,
  postgres: 5432,
  mysql: 3306,
  oracle: 1521,
  fabric_warehouse: 1433,
};

export function parseHostPortClient(
  server: string,
  defaultPort: number,
): { host: string; port: number } | null {
  if (!server) return null;
  let s = server.trim();
  if (!s) return null;
  s = s.replace(/^(tcp|np|lpc):/i, "");
  const slashIdx = s.indexOf("\\");
  if (slashIdx !== -1) s = s.slice(0, slashIdx);
  let host = s;
  let port = defaultPort;
  const commaIdx = s.lastIndexOf(",");
  if (commaIdx !== -1) {
    host = s.slice(0, commaIdx).trim();
    const p = Number(s.slice(commaIdx + 1).trim());
    if (Number.isFinite(p) && p > 0 && p < 65536) port = p;
  } else {
    const colonIdx = s.lastIndexOf(":");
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

export function fingerprintForEntry(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
): string | null {
  if (!PROBE_DB_KINDS.has(kind)) return null;
  // Task #63: TNS-only Oracle rows canonicalize to oracle:tns:<name>:0
  // (matches server-side fingerprintFor in qvdProbeCredentials.ts).
  if (kind === "oracle" && !cfg.server && cfg.tnsName) {
    // Task #63: only TNS *aliases* (chars `[a-z0-9._-]+`) are eligible
    // as credential fingerprint keys — mirrors server-side
    // fingerprintFor() so descriptor-shaped TNS values don't surface
    // an unusable key in the UI.
    const trimmed = cfg.tnsName.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) return null;
    return `oracle:tns:${trimmed.toLowerCase()}:0`;
  }
  if (!cfg.server) return null;
  const def = PROBE_DEFAULT_PORTS[kind];
  if (def === undefined) return null;
  const hp = parseHostPortClient(cfg.server, def);
  if (!hp) return null;
  return `${kind}:${hp.host.toLowerCase()}:${hp.port}`;
}
