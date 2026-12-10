import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import {
  LocalKekProvider,
  AzureKeyVaultProvider,
  ThalesCipherTrustProvider,
} from "./provider";

const SECRET = "kek-test-secret-at-least-16-chars-long";

describe("LocalKekProvider", () => {
  it("wraps and unwraps a 32-byte DEK", async () => {
    const p = new LocalKekProvider({ sessionSecret: SECRET, version: "v1" });
    const dek = randomBytes(32);
    const wrapped = await p.wrap(dek);
    expect(wrapped.kekProvider).toBe("local");
    expect(wrapped.kekVersion).toBe("v1");
    expect(wrapped.wrappedDek.length).toBeGreaterThan(40);
    const unwrapped = await p.unwrap(wrapped);
    expect(unwrapped.equals(dek)).toBe(true);
  });

  it("refuses a non-32-byte DEK", async () => {
    const p = new LocalKekProvider({ sessionSecret: SECRET });
    await expect(p.wrap(randomBytes(16))).rejects.toThrow(/must be 32 bytes/);
  });

  it("refuses to construct without SESSION_SECRET", () => {
    expect(() => new LocalKekProvider({ sessionSecret: "" })).toThrow();
    expect(() => new LocalKekProvider({ sessionSecret: "tooshort" })).toThrow();
  });

  it("v1-wrapped DEK does not unwrap under v2", async () => {
    const v1 = new LocalKekProvider({ sessionSecret: SECRET, version: "v1" });
    const v2 = new LocalKekProvider({ sessionSecret: SECRET, version: "v2" });
    const wrapped = await v1.wrap(randomBytes(32));
    // v2 provider asked to unwrap a v2-tagged wrap (forced via metadata)
    // — KEK derived from a different salt, so GCM auth fails.
    await expect(v2.unwrap({ ...wrapped, kekVersion: "v2" })).rejects.toThrow();
  });

  it("v1-wrapped DEK unwraps when the v2 provider is asked to unwrap with kekVersion=v1", async () => {
    // Rotation grace path: a v2 provider is configured, but old blobs
    // still carry kekVersion="v1". The provider derives the v1 KEK on
    // demand (from the stable SESSION_SECRET) and unwraps.
    const v1 = new LocalKekProvider({ sessionSecret: SECRET, version: "v1" });
    const v2 = new LocalKekProvider({ sessionSecret: SECRET, version: "v2" });
    const dek = randomBytes(32);
    const wrapped = await v1.wrap(dek);
    const unwrapped = await v2.unwrap(wrapped);
    expect(unwrapped.equals(dek)).toBe(true);
  });

  it("currentVersion reports the configured version", () => {
    expect(new LocalKekProvider({ sessionSecret: SECRET, version: "v9" }).currentVersion()).toBe("v9");
  });
});

describe("AzureKeyVaultProvider", () => {
  // Real implementation is exercised against a mocked Azure SDK in
  // `azure.test.ts`. Here we only assert the cheap construction +
  // config-validation path so the no-Azure-SDK suites stay fast.
  it("constructs without touching the network and validates required config", () => {
    const p = new AzureKeyVaultProvider({
      vaultUrl: "https://x.vault.azure.net/",
      keyName: "k",
    });
    expect(p.name).toBe("azure");
    expect(p.currentVersion()).toBe("latest");
    expect(
      () => new AzureKeyVaultProvider({ vaultUrl: "", keyName: "k" }),
    ).toThrow(/vaultUrl/);
  });
});

describe("ThalesCipherTrustProvider (real REST impl)", () => {
  it("constructs without touching the network and validates required config", () => {
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.local",
      keyName: "k",
      apiToken: "t",
    });
    expect(p.name).toBe("thales");
    expect(p.currentVersion()).toBe("current");
    expect(
      () => new ThalesCipherTrustProvider({ url: "", keyName: "k", apiToken: "t" }),
    ).toThrow(/url is required/);
  });
});
