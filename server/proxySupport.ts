/**
 * Task #309 — outbound HTTP(S) proxy support for locked-down hospital networks.
 *
 * On-prem installs often sit behind a corporate proxy that is the only route
 * to the public internet (or to an internal AI gateway). Node's global fetch
 * (undici) does NOT honor the conventional proxy environment variables by
 * default, so with HTTPS_PROXY set the AI calls would still try to go direct
 * and time out.
 *
 * Importing this module wires undici's `EnvHttpProxyAgent` as the global
 * dispatcher when any of HTTP_PROXY / HTTPS_PROXY (or lowercase variants) is
 * present. The agent honors NO_PROXY / no_proxy for exclusions — keep
 * internal HTTP hosts (Azure Key Vault emulators, internal AI gateways that
 * bypass the proxy, etc.) out of the proxy path with it. SQL Server traffic
 * is raw TCP, not HTTP, so it never routes through the proxy either way.
 *
 * Import order matters: this must load AFTER `./loadEnv` (the .env file may
 * be the source of the proxy variables) and BEFORE anything that makes
 * outbound fetch calls (the OpenAI SDK uses global fetch, so the global
 * dispatcher applies to it).
 */
import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";
import { logger } from "./middleware/logger";

function readProxyUrl(): string | undefined {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    undefined
  );
}

/**
 * "configured" when a proxy env var is present in the current environment.
 * Re-reads the env on every call so health/diagnostics report live truth.
 */
export function outboundProxyStatus(): "configured" | "not_configured" {
  return readProxyUrl() ? "configured" : "not_configured";
}

let applied = false;

/**
 * Idempotent: installs the env-driven proxy dispatcher once, if and only if
 * a proxy variable is set. Returns true when the dispatcher is active.
 */
export function applyOutboundProxyFromEnv(): boolean {
  if (applied) return true;
  const proxyUrl = readProxyUrl();
  if (!proxyUrl) return false;
  setGlobalDispatcher(new EnvHttpProxyAgent());
  applied = true;
  // Log the fact, never the value — proxy URLs can embed credentials.
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  logger.info(
    { noProxyConfigured: Boolean(noProxy) },
    "Outbound HTTP(S) proxy enabled from HTTP_PROXY/HTTPS_PROXY environment variables",
  );
  return true;
}

applyOutboundProxyFromEnv();
