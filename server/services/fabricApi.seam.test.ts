/**
 * Process-level gate tests for the FABRIC_API_TEST_BASE dev/e2e seam
 * (Task #488). The override is evaluated ONCE at module load, so every
 * case resets the module registry and re-imports with a controlled env.
 *
 * The contract under test: the override activates ONLY on an allowlisted
 * dev/test boot (NODE_ENV exactly "development" or "test", no
 * REPLIT_DEPLOYMENT / PORTAL_ONLY deployment marker). Every other boot —
 * production, unset, misspelled — must keep the real Fabric origin AND
 * the real trusted-URL posture, byte-identical to the var being absent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STUB_BASE = "http://127.0.0.1:45678";
const REAL_BASE = "https://api.fabric.microsoft.com/v1";
const ENV_KEYS = ["NODE_ENV", "FABRIC_API_TEST_BASE", "REPLIT_DEPLOYMENT", "PORTAL_ONLY"] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  vi.resetModules();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

async function loadFabricApi() {
  return await import("./fabricApi");
}

describe("FABRIC_API_TEST_BASE gate (module-load allowlist)", () => {
  it("NODE_ENV=production ignores the override entirely", async () => {
    process.env.NODE_ENV = "production";
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/anything`)).toBe(false);
    expect(mod.isTrustedFabricUrl("https://api.fabric.microsoft.com/v1/x")).toBe(true);
  });

  it("unset NODE_ENV is NOT dev-like — override ignored (fail closed)", async () => {
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/anything`)).toBe(false);
  });

  it("misspelled NODE_ENV is NOT dev-like — override ignored (fail closed)", async () => {
    process.env.NODE_ENV = "developmnet";
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/anything`)).toBe(false);
  });

  it("a deployment marker refuses the override even under NODE_ENV=development", async () => {
    process.env.NODE_ENV = "development";
    process.env.REPLIT_DEPLOYMENT = "1";
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/anything`)).toBe(false);
  });

  it("PORTAL_ONLY=true refuses the override even under NODE_ENV=development", async () => {
    process.env.NODE_ENV = "development";
    process.env.PORTAL_ONLY = "true";
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/anything`)).toBe(false);
  });

  it("NODE_ENV=development with no deployment marker activates the override, restricting trust to the stub origin", async () => {
    process.env.NODE_ENV = "development";
    process.env.FABRIC_API_TEST_BASE = `${STUB_BASE}/`; // trailing slash normalized
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(`${STUB_BASE}/v1`);
    expect(mod.isTrustedFabricUrl(`${STUB_BASE}/v1/workspaces/w/items`)).toBe(true);
    // SSRF posture preserved in stub mode: even the REAL origin is refused,
    // so a stubbed run can never silently follow a Location to Microsoft.
    expect(mod.isTrustedFabricUrl("https://api.fabric.microsoft.com/v1/x")).toBe(false);
    expect(mod.isTrustedFabricUrl("http://evil.example.org/v1/x")).toBe(false);
  });

  it("NODE_ENV=test with no deployment marker activates the override", async () => {
    process.env.NODE_ENV = "test";
    process.env.FABRIC_API_TEST_BASE = STUB_BASE;
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(`${STUB_BASE}/v1`);
  });

  it("without the variable, dev boots keep the real origin and trust posture", async () => {
    process.env.NODE_ENV = "development";
    const mod = await loadFabricApi();
    expect(mod.FABRIC_API_BASE).toBe(REAL_BASE);
    expect(mod.isTrustedFabricUrl("https://api.fabric.microsoft.com/v1/x")).toBe(true);
    expect(mod.isTrustedFabricUrl("http://127.0.0.1:9999/v1/x")).toBe(false);
  });
});
