import { getSecretSync, getSecretsProvider } from "../secrets/provider";

/**
 * Key-Encryption-Key (KEK) provider interface.
 *
 * Task #73 — Application-layer envelope encryption.
 *
 * Each blob (uploaded source QVD/QVW/QVF, generated PBIX, captured
 * baseline PNG) is encrypted with a fresh per-blob AES-256-GCM
 * data-encryption-key (DEK). The DEK is then wrapped (encrypted)
 * by a long-lived KEK that is supplied by one of the providers
 * implemented here.
 *
 * The split lets us rotate the KEK (re-wrap every DEK) without
 * having to re-encrypt the actual blob ciphertext — see
 * `scripts/rotate-kek.ts`.
 *
 * Three providers ship today:
 *   - LocalKekProvider (dev/CI; KEK derived from SESSION_SECRET)
 *   - AzureKeyVaultProvider (stub — install @azure/keyvault-keys
 *     and @azure/identity to enable; mirrors the S3 adapter pattern)
 *   - ThalesCipherTrustProvider (stub — install @thalesgroup/ciphertrust
 *     SDK to enable; matches the typical hospital HSM)
 *
 * Selection is driven by env var `KEK_PROVIDER` ∈ {local, azure, thales}.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

export interface WrappedDek {
  /** Base64-encoded ciphertext of the DEK. */
  wrappedDek: string;
  /** Provider identifier, persisted alongside the blob. */
  kekProvider: KekProviderName;
  /** Provider-specific KEK version string (e.g. "v1", Azure key version, etc). */
  kekVersion: string;
}

export type KekProviderName = "local" | "azure" | "thales";

export interface KekProvider {
  readonly name: KekProviderName;
  /** Wrap (encrypt) a 32-byte DEK with the current active KEK. */
  wrap(dek: Buffer): Promise<WrappedDek>;
  /**
   * Unwrap (decrypt) a previously-wrapped DEK. The provider MUST be
   * able to unwrap any DEK whose `kekVersion` is still retained
   * (typically: current active version + previous version for the
   * 90-day rotation grace window).
   */
  unwrap(wrapped: { wrappedDek: string; kekVersion: string }): Promise<Buffer>;
  /** Returns the version that fresh `wrap()` calls will tag. */
  currentVersion(): string;
}

/**
 * Local KEK provider — derives a 32-byte KEK from `SESSION_SECRET`
 * via scrypt. Suitable for dev, CI, and single-node on-prem
 * installs whose threat model accepts "filesystem access ⇒ key
 * disclosure". For multi-tenant or HSM-mandated deployments the
 * operator MUST switch to AzureKeyVaultProvider or
 * ThalesCipherTrustProvider.
 *
 * Algorithm: AES-256-GCM. Wire format of `wrappedDek` is
 * base64(iv | authTag | ciphertext) — bit-identical to
 * `server/services/secretCrypto.ts` so the same threat-model
 * reasoning applies.
 *
 * Versioning: `KEK_LOCAL_VERSION` env var (default "v1"). Rotation
 * is operator-driven — bump the version string and re-run
 * `scripts/rotate-kek.ts` after also rotating SESSION_SECRET.
 */
const ALGO = "aes-256-gcm";
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const SALT_PREFIX = Buffer.from("vizshift.kek.");

export class LocalKekProvider implements KekProvider {
  readonly name = "local" as const;
  private readonly version: string;
  private sessionSecret: string;
  private readonly pinned: boolean;

  constructor(opts?: { sessionSecret?: string; version?: string }) {
    // Routes through the SecretsProvider so a Vault-backed install
    // gets fresh SESSION_SECRET on rotation without a restart. When
    // the caller passes an explicit `sessionSecret` (test path) we
    // pin it; otherwise we subscribe to provider rotations so that a
    // SESSION_SECRET change in Vault re-derives the KEK live.
    const explicit = opts?.sessionSecret;
    const secret = explicit ?? getSecretSync("SESSION_SECRET") ?? "";
    if (!secret || secret.length < 16) {
      throw new Error(
        "LocalKekProvider requires SESSION_SECRET (>=16 chars) to derive a KEK.",
      );
    }
    this.sessionSecret = secret;
    this.pinned = explicit !== undefined;
    this.version = opts?.version ?? process.env.KEK_LOCAL_VERSION ?? "v1";

    if (!this.pinned) {
      // Live-rotation hook: when the SecretsProvider observes a Vault
      // KV-version change for SESSION_SECRET, replace the in-memory
      // copy so the next `wrap` / `unwrap` derives from fresh material
      // — keeping us consistent with `secretCrypto.ts` (which reads
      // `getSecretSync` on every call) and avoiding the stale-key
      // operational hazard.
      try {
        getSecretsProvider().onRotate("SESSION_SECRET", (next) => {
          if (next.value && next.value.length >= 16) {
            this.sessionSecret = next.value;
          }
        });
      } catch {
        // Provider not initialized in some test paths; safe to ignore.
      }
    }
  }

  private deriveKey(version: string): Buffer {
    // Always re-read through getSecretSync on the hot path so a
    // rotation that lands between constructor + first wrap (or
    // between wraps) is honored even if the onRotate dispatch
    // hasn't fired yet. Pinned (test) instances skip the re-read.
    const live = this.pinned
      ? this.sessionSecret
      : getSecretSync("SESSION_SECRET") ?? this.sessionSecret;
    return scryptSync(live, Buffer.concat([SALT_PREFIX, Buffer.from(version)]), KEY_LEN);
  }

  currentVersion(): string {
    return this.version;
  }

  async wrap(dek: Buffer): Promise<WrappedDek> {
    if (dek.length !== KEY_LEN) {
      throw new Error(`LocalKekProvider.wrap: DEK must be ${KEY_LEN} bytes, got ${dek.length}`);
    }
    const key = this.deriveKey(this.version);
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGO, key, iv);
    const ct = Buffer.concat([cipher.update(dek), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      wrappedDek: Buffer.concat([iv, tag, ct]).toString("base64"),
      kekProvider: this.name,
      kekVersion: this.version,
    };
  }

  async unwrap(wrapped: { wrappedDek: string; kekVersion: string }): Promise<Buffer> {
    const buf = Buffer.from(wrapped.wrappedDek, "base64");
    if (buf.length < IV_LEN + TAG_LEN + 1) {
      throw new Error("LocalKekProvider.unwrap: payload too short");
    }
    const iv = buf.subarray(0, IV_LEN);
    const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const ct = buf.subarray(IV_LEN + TAG_LEN);
    const key = this.deriveKey(wrapped.kekVersion);
    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    try {
      const dek = Buffer.concat([decipher.update(ct), decipher.final()]);
      if (dek.length !== KEY_LEN) {
        throw new Error("unwrapped DEK has unexpected length");
      }
      return dek;
    } catch (err) {
      throw new Error(
        `LocalKekProvider.unwrap failed (kekVersion=${wrapped.kekVersion}): ${(err as Error).message}`,
      );
    }
  }
}

/**
 * Azure Key Vault KEK provider. Wraps the per-blob DEK with a key
 * resident in an Azure Key Vault HSM-backed key (or software key in
 * lower environments). Default algorithm is A256KW (AES Key Wrap)
 * which expects a 32-byte input, matching our DEK length exactly
 * and avoiding the latency cost of RsaOaep256 round-trips.
 *
 * Env config (read by `getKekProvider()`):
 *   AZURE_KEY_VAULT_URL   — e.g. https://kv-example.vault.azure.net
 *   AZURE_KEY_NAME        — key identifier (no version suffix)
 *   AZURE_KEY_VERSION     — optional pin; omit to track the
 *                           current version (rotation-friendly)
 *   AZURE_KEY_WRAP_ALGO   — optional override (default A256KW;
 *                           operators using an RSA key MUST set
 *                           "RSA-OAEP-256")
 *
 * Authentication: DefaultAzureCredential — picks up
 * managed-identity in production, az-cli in dev. No credential
 * material crosses this process boundary.
 *
 * The Azure SDK is loaded via dynamic import so installations that
 * don't enable the Azure backend pay no startup cost.
 */
type AzureCryptoClient = {
  wrapKey: (algo: string, key: Uint8Array) => Promise<{ result: Uint8Array; keyID?: string }>;
  unwrapKey: (algo: string, encryptedKey: Uint8Array) => Promise<{ result: Uint8Array }>;
};

export class AzureKeyVaultProvider implements KekProvider {
  readonly name = "azure" as const;
  private readonly vaultUrl: string;
  private readonly keyName: string;
  private readonly pinnedVersion: string | undefined;
  private readonly algo: string;
  private clientByVersion: Map<string, Promise<AzureCryptoClient>> = new Map();
  private currentKeyVersion: string | null = null;

  constructor(cfg: { vaultUrl: string; keyName: string; keyVersion?: string; algo?: string }) {
    if (!cfg.vaultUrl) throw new Error("AzureKeyVaultProvider: vaultUrl is required");
    if (!cfg.keyName) throw new Error("AzureKeyVaultProvider: keyName is required");
    this.vaultUrl = cfg.vaultUrl.replace(/\/$/, "");
    this.keyName = cfg.keyName;
    this.pinnedVersion = cfg.keyVersion?.trim() || undefined;
    this.algo = cfg.algo ?? process.env.AZURE_KEY_WRAP_ALGO ?? "A256KW";
  }

  /**
   * Returns the version label that fresh `wrap()` calls will tag.
   * For Azure that's either the operator-pinned `AZURE_KEY_VERSION`
   * or — when unpinned — a literal sentinel `latest`. The actual
   * resolved-at-wrap-time version (returned by Key Vault on
   * wrapKey) is stored alongside the wrapped DEK so unwrap can
   * always target the exact key that wrapped it, even if the
   * vault has rotated since.
   */
  currentVersion(): string {
    return this.pinnedVersion ?? this.currentKeyVersion ?? "latest";
  }

  private async clientFor(version: string): Promise<AzureCryptoClient> {
    const cached = this.clientByVersion.get(version);
    if (cached) return cached;
    const promise = (async () => {
      const [{ CryptographyClient }, { DefaultAzureCredential }] = await Promise.all([
        import("@azure/keyvault-keys"),
        import("@azure/identity"),
      ]);
      const credential = new DefaultAzureCredential();
      const keyId =
        version && version !== "latest"
          ? `${this.vaultUrl}/keys/${this.keyName}/${version}`
          : `${this.vaultUrl}/keys/${this.keyName}`;
      return new CryptographyClient(keyId, credential) as unknown as AzureCryptoClient;
    })();
    this.clientByVersion.set(version, promise);
    return promise;
  }

  async wrap(dek: Buffer): Promise<WrappedDek> {
    if (dek.length !== KEY_LEN) {
      throw new Error(`AzureKeyVaultProvider.wrap: DEK must be ${KEY_LEN} bytes, got ${dek.length}`);
    }
    const requested = this.pinnedVersion ?? "latest";
    const client = await this.clientFor(requested);
    const result = await client.wrapKey(this.algo, dek);
    // Key Vault returns the fully-qualified keyID so we can pin
    // the exact version that did the wrap, surviving subsequent
    // operator-driven key rotations.
    let resolvedVersion = requested;
    const keyId = result.keyID;
    if (keyId) {
      const parts = keyId.split("/").filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) resolvedVersion = last;
    }
    if (!this.pinnedVersion) this.currentKeyVersion = resolvedVersion;
    return {
      wrappedDek: Buffer.from(result.result).toString("base64"),
      kekProvider: this.name,
      kekVersion: resolvedVersion,
    };
  }

  async unwrap(wrapped: { wrappedDek: string; kekVersion: string }): Promise<Buffer> {
    const client = await this.clientFor(wrapped.kekVersion || "latest");
    const blob = Buffer.from(wrapped.wrappedDek, "base64");
    const result = await client.unwrapKey(this.algo, blob);
    const dek = Buffer.from(result.result);
    if (dek.length !== KEY_LEN) {
      throw new Error(`AzureKeyVaultProvider.unwrap: unexpected DEK length ${dek.length}`);
    }
    return dek;
  }
}

/**
 * Thales CipherTrust Manager KEK provider. CipherTrust does not ship
 * a maintained npm SDK as of this writing; the customer's vendor
 * contact confirmed the public REST API
 * (`/v1/vault/keys2/{name}/wrap` + `/unwrap`) is the supported
 * integration point. We use it via Node's native `fetch` — no
 * additional dependency added to the lockfile.
 *
 * Algorithm: AES/KWP/NoPadding (CipherTrust's default for symmetric
 * key wrapping; equivalent to RFC 5649 AES-KWP). Sends the DEK
 * base64-encoded; receives a base64 wrapped blob.
 *
 * Env config (read by `getKekProvider()`):
 *   THALES_CIPHERTRUST_URL — base URL, e.g. https://ct.example.local
 *   THALES_KEY_NAME        — key name in the vault
 *   THALES_API_TOKEN       — bearer token (or rotate to mTLS cert
 *                            via THALES_CLIENT_CERT_PATH for prod)
 *   THALES_KEY_VERSION     — optional pin; omitted = "current"
 *
 * `kekVersion` returned alongside each wrap is the CipherTrust
 * key UUID + a version counter ("uuid:N") so wraps survive operator
 * rotations within the documented 90-day grace window.
 */
export class ThalesCipherTrustProvider implements KekProvider {
  readonly name = "thales" as const;
  private readonly url: string;
  private readonly keyName: string;
  private readonly apiToken: string;
  private readonly pinnedVersion: string | undefined;
  private currentKeyVersion: string | null = null;

  constructor(cfg: { url: string; keyName: string; apiToken: string; keyVersion?: string }) {
    if (!cfg.url) throw new Error("ThalesCipherTrustProvider: url is required");
    if (!cfg.keyName) throw new Error("ThalesCipherTrustProvider: keyName is required");
    if (!cfg.apiToken) throw new Error("ThalesCipherTrustProvider: apiToken is required");
    this.url = cfg.url.replace(/\/$/, "");
    this.keyName = cfg.keyName;
    this.apiToken = cfg.apiToken;
    this.pinnedVersion = cfg.keyVersion?.trim() || undefined;
  }

  currentVersion(): string {
    return this.pinnedVersion ?? this.currentKeyVersion ?? "current";
  }

  private async call(
    op: "wrap" | "unwrap",
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const endpoint = `${this.url}/v1/vault/keys2/${encodeURIComponent(this.keyName)}/${op}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiToken}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`ThalesCipherTrustProvider.${op} HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async wrap(dek: Buffer): Promise<WrappedDek> {
    if (dek.length !== KEY_LEN) {
      throw new Error(`ThalesCipherTrustProvider.wrap: DEK must be ${KEY_LEN} bytes, got ${dek.length}`);
    }
    const body: Record<string, unknown> = {
      algorithm: "AES/KWP/NoPadding",
      material: dek.toString("base64"),
      encoding: "base64",
    };
    if (this.pinnedVersion) body.keyVersion = this.pinnedVersion;
    const out = await this.call("wrap", body);
    const material = String(out.material ?? "");
    if (!material) throw new Error("ThalesCipherTrustProvider.wrap: empty material in response");
    // CipherTrust returns the resolved key uuid + version on every
    // wrap. We compose `<uuid>:<version>` as our kekVersion so
    // unwrap targets exactly the wrapping key, even after rotation.
    const uuid = String(out.id ?? out.uuid ?? "unknown");
    const version = String(out.version ?? this.pinnedVersion ?? "0");
    const composite = `${uuid}:${version}`;
    if (!this.pinnedVersion) this.currentKeyVersion = composite;
    return {
      wrappedDek: material,
      kekProvider: this.name,
      kekVersion: composite,
    };
  }

  async unwrap(wrapped: { wrappedDek: string; kekVersion: string }): Promise<Buffer> {
    const body: Record<string, unknown> = {
      algorithm: "AES/KWP/NoPadding",
      material: wrapped.wrappedDek,
      encoding: "base64",
    };
    // Split composite "uuid:N" back into the version field; fall
    // through to "current" if the wrap was created before the
    // composite format (e.g. test fixtures).
    const colonIdx = wrapped.kekVersion.lastIndexOf(":");
    if (colonIdx > 0) body.keyVersion = wrapped.kekVersion.slice(colonIdx + 1);
    const out = await this.call("unwrap", body);
    const material = String(out.material ?? "");
    if (!material) throw new Error("ThalesCipherTrustProvider.unwrap: empty material in response");
    const dek = Buffer.from(material, "base64");
    if (dek.length !== KEY_LEN) {
      throw new Error(`ThalesCipherTrustProvider.unwrap: unexpected DEK length ${dek.length}`);
    }
    return dek;
  }
}

let cached: KekProvider | null = null;

export function getKekProvider(): KekProvider {
  if (cached) return cached;
  const name = (process.env.KEK_PROVIDER ?? "local").toLowerCase();
  if (name === "local") {
    cached = new LocalKekProvider();
  } else if (name === "azure") {
    cached = new AzureKeyVaultProvider({
      vaultUrl: required("AZURE_KEY_VAULT_URL"),
      keyName: required("AZURE_KEY_NAME"),
      keyVersion: getSecretSync("AZURE_KEY_VERSION") ?? undefined,
    });
  } else if (name === "thales") {
    cached = new ThalesCipherTrustProvider({
      url: required("THALES_CIPHERTRUST_URL"),
      keyName: required("THALES_KEY_NAME"),
      apiToken: required("THALES_API_TOKEN"),
      keyVersion: getSecretSync("THALES_KEY_VERSION") ?? undefined,
    });
  } else {
    throw new Error(`Unknown KEK_PROVIDER: ${name}. Expected 'local' | 'azure' | 'thales'.`);
  }
  return cached;
}

export function resetKekProviderForTests(): void {
  cached = null;
}

function required(key: string): string {
  // Routes through the SecretsProvider sync cache so credentials like
  // THALES_API_TOKEN / AZURE_KEY_VERSION can be sourced from Vault and
  // honor live rotation. Falls through to env on cache miss (handled
  // inside getSecretSync) so dev-only `.env` installs still work.
  const v = getSecretSync(key);
  if (!v) throw new Error(`${key} is required when KEK_PROVIDER selects that backend`);
  return v;
}
