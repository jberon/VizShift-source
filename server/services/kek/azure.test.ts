import { describe, it, expect, vi, beforeEach } from "vitest";
import { AzureKeyVaultProvider } from "./provider";

const wrapKey = vi.fn();
const unwrapKey = vi.fn();

vi.mock("@azure/keyvault-keys", () => ({
  CryptographyClient: function CryptographyClient(this: any, keyId: string) {
    this.keyId = keyId;
    this.wrapKey = (algo: string, key: Uint8Array) => wrapKey(algo, key, keyId);
    this.unwrapKey = (algo: string, ct: Uint8Array) => unwrapKey(algo, ct, keyId);
  },
}));

vi.mock("@azure/identity", () => ({
  DefaultAzureCredential: function DefaultAzureCredential(this: any) {
    return this;
  },
}));

beforeEach(() => {
  wrapKey.mockReset();
  unwrapKey.mockReset();
});

describe("AzureKeyVaultProvider", () => {
  it("wraps a 32-byte DEK via A256KW and surfaces the resolved key version", async () => {
    wrapKey.mockResolvedValue({
      result: new Uint8Array([1, 2, 3, 4, 5]),
      keyID: "https://kv.vault.azure.net/keys/k1/abc123def456",
    });
    const p = new AzureKeyVaultProvider({
      vaultUrl: "https://kv.vault.azure.net/",
      keyName: "k1",
    });
    const dek = Buffer.alloc(32, 7);
    const wrapped = await p.wrap(dek);
    expect(wrapped.kekProvider).toBe("azure");
    expect(wrapped.kekVersion).toBe("abc123def456");
    expect(wrapped.wrappedDek).toBe(Buffer.from([1, 2, 3, 4, 5]).toString("base64"));
    expect(wrapKey).toHaveBeenCalledWith("A256KW", dek, expect.stringContaining("/keys/k1"));
    // Unpinned: latest tracking remembers the resolved version.
    expect(p.currentVersion()).toBe("abc123def456");
  });

  it("rejects DEKs that aren't 32 bytes (the contract for AES-256)", async () => {
    const p = new AzureKeyVaultProvider({ vaultUrl: "https://x", keyName: "k" });
    await expect(p.wrap(Buffer.alloc(16))).rejects.toThrow(/32 bytes/);
  });

  it("pins to AZURE_KEY_VERSION when supplied", async () => {
    wrapKey.mockResolvedValue({
      result: new Uint8Array([9, 9, 9]),
      keyID: "https://kv.vault.azure.net/keys/k1/v-pinned",
    });
    const p = new AzureKeyVaultProvider({
      vaultUrl: "https://kv.vault.azure.net",
      keyName: "k1",
      keyVersion: "v-pinned",
    });
    expect(p.currentVersion()).toBe("v-pinned");
    await p.wrap(Buffer.alloc(32, 1));
    expect(wrapKey).toHaveBeenCalledWith(
      "A256KW",
      expect.any(Uint8Array),
      "https://kv.vault.azure.net/keys/k1/v-pinned",
    );
  });

  it("unwraps via the version recorded on the wrap (rotation grace path)", async () => {
    unwrapKey.mockResolvedValue({ result: new Uint8Array(Buffer.alloc(32, 3)) });
    const p = new AzureKeyVaultProvider({ vaultUrl: "https://x", keyName: "k1" });
    const dek = await p.unwrap({
      wrappedDek: Buffer.from([1, 2, 3]).toString("base64"),
      kekVersion: "old-version-xyz",
    });
    expect(dek.length).toBe(32);
    expect(unwrapKey).toHaveBeenCalledWith(
      "A256KW",
      expect.any(Uint8Array),
      expect.stringContaining("/keys/k1/old-version-xyz"),
    );
  });

  it("refuses to construct without vaultUrl or keyName", () => {
    expect(() => new AzureKeyVaultProvider({ vaultUrl: "", keyName: "k" })).toThrow(/vaultUrl/);
    expect(() => new AzureKeyVaultProvider({ vaultUrl: "https://x", keyName: "" })).toThrow(
      /keyName/,
    );
  });

  it("rejects unwrap that returns a non-32-byte DEK (defensive)", async () => {
    unwrapKey.mockResolvedValue({ result: new Uint8Array(16) });
    const p = new AzureKeyVaultProvider({ vaultUrl: "https://x", keyName: "k" });
    await expect(
      p.unwrap({ wrappedDek: Buffer.from([0]).toString("base64"), kekVersion: "v1" }),
    ).rejects.toThrow(/unexpected DEK length/);
  });
});
