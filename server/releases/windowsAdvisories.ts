import { z } from "zod";
import type { WindowsSecurityCounts, WindowsSecurityFinding } from "@shared/windowsRelease";
import { packageNameSchema, type WindowsAdvisoryInventory } from "./windowsInventory";

// Public npm's bulk advisory API checks the submitted exact versions. No npm
// install, lifecycle scripts, credential forwarding, or environment registry.
export const WINDOWS_ADVISORY_URL = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk";
export const WINDOWS_ADVISORY_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const severitySchema = z.enum(["info", "low", "moderate", "high", "critical"]);
const advisorySchema = z.object({
  id: z.number().int().nonnegative().safe(),
  severity: severitySchema,
  vulnerable_versions: z.string().min(1).max(2000),
  url: z.string().max(1000),
});

export interface AdvisoryScopeResult {
  counts: WindowsSecurityCounts;
  findings: WindowsSecurityFinding[];
}

function publicAdvisoryUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && ((url.hostname === "github.com" && /^\/advisories\/GHSA-[a-z0-9-]+$/.test(url.pathname))
        || (["npmjs.com", "www.npmjs.com"].includes(url.hostname) && /^\/advisories\/\d+$/.test(url.pathname)))
      ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

/** Error objects and incomplete/malformed responses can never mean zero findings. */
export function evaluateWindowsAdvisories(
  response: unknown, submitted: Record<string, string[]>, scope: "full" | "production",
): AdvisoryScopeResult {
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    throw new Error("Invalid advisory response");
  }
  const counts: WindowsSecurityCounts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  const findings: WindowsSecurityFinding[] = [];
  const seen = new Set<string>();
  for (const [name, values] of Object.entries(response)) {
    if (!packageNameSchema.safeParse(name).success || !Object.hasOwn(submitted, name)
      || !Array.isArray(values) || values.length === 0 || values.length > 2000) {
      throw new Error("Unexpected advisory package");
    }
    for (const value of values) {
      const advisory = advisorySchema.parse(value);
      const key = `${name}:${advisory.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > 10_000) throw new Error("Too many advisories");
      counts[advisory.severity]++;
      counts.total++;
      if (findings.length < 20) {
        findings.push({
          packageName: name, advisoryId: String(advisory.id),
          severity: advisory.severity, url: publicAdvisoryUrl(advisory.url), scope,
        });
      }
    }
  }
  return { counts, findings };
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error("Registry unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) throw new Error("Registry response too large");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * At most two requests, a single total deadline and bounded bodies. Checking
 * full and production separately preserves what each scope actually proves.
 */
export async function auditWindowsInventory(
  inventory: WindowsAdvisoryInventory,
  fetcher: typeof fetch = fetch,
  timeoutMs = WINDOWS_ADVISORY_TIMEOUT_MS,
): Promise<{ full: AdvisoryScopeResult; production: AdvisoryScopeResult }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Registry deadline exceeded"));
    }, timeoutMs);
    timer.unref?.();
  });
  const scope = async (name: "full" | "production"): Promise<AdvisoryScopeResult> => {
    const response = await fetcher(WINDOWS_ADVISORY_URL, {
      method: "POST", redirect: "error", signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(inventory[name]),
    });
    return evaluateWindowsAdvisories(await boundedJson(response), inventory[name], name);
  };
  try {
    const [full, production] = await Promise.race([
      Promise.all([scope("full"), scope("production")]), deadline,
    ]);
    return { full, production };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}