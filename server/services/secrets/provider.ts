/**
 * Secrets provider abstraction (Task #74).
 *
 * Closes assessment gap **G4**. Hospital IAM teams mandate HashiCorp
 * Vault or CyberArk for non-human secrets, with rotation hooks. Pre-
 * task, every secret was read directly from `process.env.<NAME>` —
 * fine for `.env` installs but unable to honor lease renewal,
 * version pinning, or rotation callbacks.
 *
 * Resolution order is selected at boot via `SECRETS_PROVIDER`:
 *   - `env`        (default) — wraps `process.env` with the provider
 *                  shape. `leaseTtl: null`, no rotation. The behavior
 *                  every existing install already has.
 *   - `vault`      — HashiCorp Vault KV-v2 + AppRole. Lease renewal
 *                  loop refreshes the AppRole token at TTL/2 and
 *                  re-reads each subscribed secret on its KV
 *                  metadata version. `onRotate` callbacks dispatch
 *                  when the version changes.
 *   - `cyberark`   — CyberArk CCP (mTLS) / Conjur REST integration.
 *                  Fully implemented: config-validated at construction
 *                  (fail-closed in production), polling rotation with
 *                  `onRotate` dispatch. See docs/secrets.md §CyberArk.
 *
 * Sync access (`getSecretSync(name)`) is supported for the existing
 * codebase — boot calls `bootSecrets()` to prime the in-memory cache
 * before any consumer runs. Vault renewal updates the cache + fires
 * registered callbacks.
 *
 * Boot validation (`validateProductionSecrets`) enforces the G9
 * production-gate-password guard plus minimum entropy on
 * SESSION_SECRET — moved out of `server/index.ts` so the check holds
 * regardless of which provider supplied the value.
 *
 * Audit: every successful Vault renewal / rotation emits an
 * `appendAuditLog({action: "secret_rotated", details: {name,
 * provider, version}})` row best-effort. CyberArk rotation hooks
 * land here when the stub graduates.
 */

// Deliberate lazy-use cycle: db/provider reads getSecretSync from this
// module at runtime (hasMssqlConfig), and validateProductionSecrets below
// reads the provider at runtime. Neither touches the other at module-init
// time, so the circular import is safe.
import { resolveDbProvider } from "../../db/provider";

const KEY_LEN_MIN_SESSION = 32;
const KEY_LEN_MIN_GATE = 12;
const DEFAULT_GATE = "vizshift";

export type SecretsProviderName = "env" | "vault" | "cyberark";

export interface SecretValue {
  value: string;
  version: string | null;
  leaseTtl: number | null;
  source: SecretsProviderName;
}

export type RotationCallback = (next: SecretValue) => void | Promise<void>;

export interface SecretsProvider {
  readonly name: SecretsProviderName;
  get(name: string): Promise<SecretValue | null>;
  getMany(names: string[]): Promise<Record<string, SecretValue | null>>;
  /** Returns an unsubscribe handle. */
  onRotate(name: string, cb: RotationCallback): () => void;
  shutdown?(): Promise<void>;
}

// ──────────────────────────────────────────────────────────────────
// EnvProvider — wraps process.env with the provider shape
// ──────────────────────────────────────────────────────────────────
export class EnvProvider implements SecretsProvider {
  readonly name = "env" as const;
  private callbacks = new Map<string, Set<RotationCallback>>();

  async get(name: string): Promise<SecretValue | null> {
    const v = process.env[name];
    if (v === undefined || v === "") return null;
    return { value: v, version: null, leaseTtl: null, source: "env" };
  }

  async getMany(names: string[]): Promise<Record<string, SecretValue | null>> {
    const out: Record<string, SecretValue | null> = {};
    for (const n of names) out[n] = await this.get(n);
    return out;
  }

  onRotate(name: string, cb: RotationCallback): () => void {
    // Env-provider has no rotation source, but we register the
    // callback anyway so callers can use the same wiring across
    // providers. Rotations are exposed via `notifyRotationForTest`.
    let bucket = this.callbacks.get(name);
    if (!bucket) {
      bucket = new Set();
      this.callbacks.set(name, bucket);
    }
    bucket.add(cb);
    return () => bucket!.delete(cb);
  }

  /** Test-only: synthesize an env rotation. */
  async notifyRotationForTest(name: string): Promise<void> {
    const value = await this.get(name);
    if (!value) return;
    const bucket = this.callbacks.get(name);
    if (!bucket) return;
    for (const cb of Array.from(bucket)) await cb(value);
  }
}

// ──────────────────────────────────────────────────────────────────
// VaultProvider — HashiCorp Vault KV-v2 + AppRole
// ──────────────────────────────────────────────────────────────────
export interface VaultProviderConfig {
  /** e.g. https://vault.example.internal:8200 */
  addr: string;
  /** AppRole role_id */
  roleId: string;
  /** AppRole secret_id */
  secretId: string;
  /** KV-v2 mount, default "secret" */
  mount?: string;
  /** Path prefix inside the mount, default "vizshift" */
  pathPrefix?: string;
  /** Renewal poll interval ms (cache freshness check), default 60_000 */
  pollMs?: number;
  /** Auth token TTL fraction at which to re-login, default 0.5 (re-login at 50% of TTL) */
  reloginAtFraction?: number;
  /** Override fetch (for tests) */
  fetchImpl?: typeof fetch;
}

interface VaultLogin {
  clientToken: string;
  leaseDurationSec: number;
  renewable: boolean;
  acquiredAt: number;
}

interface KvReadResponse {
  data: { data: Record<string, unknown>; metadata: { version: number } };
}

export class VaultProvider implements SecretsProvider {
  readonly name = "vault" as const;
  private readonly addr: string;
  private readonly roleId: string;
  private readonly secretId: string;
  private readonly mount: string;
  private readonly pathPrefix: string;
  private readonly pollMs: number;
  private readonly reloginAtFraction: number;
  private readonly fetchImpl: typeof fetch;

  private login: VaultLogin | null = null;
  private cache = new Map<string, SecretValue>();
  private callbacks = new Map<string, Set<RotationCallback>>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(cfg: VaultProviderConfig) {
    if (!cfg.addr || !cfg.roleId || !cfg.secretId) {
      throw new Error(
        "VaultProvider requires addr, roleId, and secretId (configure VAULT_ADDR, VAULT_APPROLE_ROLE_ID, VAULT_APPROLE_SECRET_ID).",
      );
    }
    this.addr = cfg.addr.replace(/\/+$/, "");
    this.roleId = cfg.roleId;
    this.secretId = cfg.secretId;
    this.mount = cfg.mount ?? "secret";
    this.pathPrefix = (cfg.pathPrefix ?? "vizshift").replace(/^\/+|\/+$/g, "");
    this.pollMs = cfg.pollMs ?? 60_000;
    this.reloginAtFraction = cfg.reloginAtFraction ?? 0.5;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  private secretPath(name: string): string {
    return `${this.pathPrefix}/${name}`;
  }

  private async ensureLogin(): Promise<string> {
    if (this.login) {
      const ageMs = Date.now() - this.login.acquiredAt;
      const ttlMs = this.login.leaseDurationSec * 1000;
      if (ageMs < ttlMs * this.reloginAtFraction) {
        return this.login.clientToken;
      }
    }
    const url = `${this.addr}/v1/auth/approle/login`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role_id: this.roleId, secret_id: this.secretId }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Vault AppRole login failed: HTTP ${res.status} ${body}`);
    }
    const json = (await res.json()) as {
      auth?: { client_token: string; lease_duration: number; renewable: boolean };
    };
    if (!json.auth?.client_token) {
      throw new Error("Vault AppRole login: missing auth.client_token in response");
    }
    this.login = {
      clientToken: json.auth.client_token,
      leaseDurationSec: json.auth.lease_duration || 3600,
      renewable: json.auth.renewable !== false,
      acquiredAt: Date.now(),
    };
    return this.login.clientToken;
  }

  private async readKvOnce(name: string): Promise<SecretValue | null> {
    const token = await this.ensureLogin();
    const url = `${this.addr}/v1/${this.mount}/data/${this.secretPath(name)}`;
    const res = await this.fetchImpl(url, {
      headers: { "X-Vault-Token": token },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Vault KV read ${name} failed: HTTP ${res.status} ${body}`);
    }
    const json = (await res.json()) as KvReadResponse;
    // Convention: secret payload stores `{ value: "..." }`; if a
    // multi-key secret is stored we take the `value` field (mirrors
    // the `node-vault` example layout).
    const raw = json?.data?.data;
    if (!raw || typeof raw !== "object") return null;
    const value = typeof raw.value === "string" ? raw.value : null;
    if (value === null) return null;
    const version = json?.data?.metadata?.version
      ? String(json.data.metadata.version)
      : null;
    return {
      value,
      version,
      leaseTtl: this.login?.leaseDurationSec ?? null,
      source: "vault",
    };
  }

  async get(name: string): Promise<SecretValue | null> {
    const fresh = await this.readKvOnce(name);
    if (fresh) {
      const prev = this.cache.get(name);
      this.cache.set(name, fresh);
      if (prev && prev.version !== fresh.version) {
        await this.dispatchRotation(name, fresh);
      }
    } else {
      this.cache.delete(name);
    }
    return fresh;
  }

  async getMany(names: string[]): Promise<Record<string, SecretValue | null>> {
    const out: Record<string, SecretValue | null> = {};
    for (const n of names) out[n] = await this.get(n);
    return out;
  }

  onRotate(name: string, cb: RotationCallback): () => void {
    let bucket = this.callbacks.get(name);
    if (!bucket) {
      bucket = new Set();
      this.callbacks.set(name, bucket);
    }
    bucket.add(cb);
    if (!this.pollTimer) this.startPolling();
    return () => bucket!.delete(cb);
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.refreshSubscribed().catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[secrets/vault] renewal cycle failed:", err);
      });
    }, this.pollMs);
    this.pollTimer.unref?.();
  }

  /** Test-friendly forced renewal pass over every subscribed secret. */
  async refreshSubscribed(): Promise<void> {
    for (const name of Array.from(this.callbacks.keys())) {
      try {
        const fresh = await this.readKvOnce(name);
        if (!fresh) continue;
        const prev = this.cache.get(name);
        this.cache.set(name, fresh);
        if (!prev || prev.version !== fresh.version) {
          await this.dispatchRotation(name, fresh);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[secrets/vault] refresh ${name} failed:`, err);
      }
    }
  }

  private async dispatchRotation(name: string, value: SecretValue): Promise<void> {
    const bucket = this.callbacks.get(name);
    if (bucket) {
      for (const cb of Array.from(bucket)) {
        try {
          await cb(value);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error(`[secrets/vault] rotation callback for ${name} failed:`, err);
        }
      }
    }
    // Best-effort audit row — see secret_rotated action (migration 0021).
    try {
      const { appendAuditLog } = await import("../../audit/chain");
      await appendAuditLog({
        jobId: null,
        action: "secret_rotated",
        details: {
          name,
          provider: this.name,
          version: value.version,
        },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: null,
      });
    } catch {
      // Audit-chain hiccup must never wedge a rotation; logged above.
    }
  }

  async shutdown(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// CyberArkProvider — CCP REST + mTLS  OR  Conjur REST + API key
// ──────────────────────────────────────────────────────────────────
/**
 * Production CyberArk integration (Task #160). Two backends, picked
 * by `CYBERARK_MODE`:
 *
 *   - `ccp`    — CyberArk Central Credential Provider AIMWebService.
 *                 GET https://<host>/AIMWebService/api/Accounts?
 *                     AppID=<appid>&Safe=<safe>&Object=<name>
 *                 mTLS client-cert authn + IP allow-list at the CCP
 *                 host side. The cert/key/CA are read from disk paths
 *                 supplied by env (or k8s `Secret` projected as files).
 *   - `conjur` — CyberArk Conjur Cloud / Conjur Enterprise REST.
 *                 POST /authn/<account>/<host-id>/authenticate with
 *                 the API key as the request body, returns a base64
 *                 access token. Then
 *                 GET /secrets/<account>/variable/<urlencoded-id>
 *                 with `Authorization: Token token="<b64>"`.
 *
 * Both modes implement the same `SecretsProvider` contract Vault uses:
 * `get` is async + cache-backed; `onRotate` registers a callback that
 * fires when a poll discovers a changed value (CCP returns a
 * monotonically-increasing `Version` field; Conjur returns a `version`
 * query parameter — we hash the value as a fallback if the backend
 * doesn't expose one). Best-effort audit `secret_rotated` row on
 * dispatch, identical to VaultProvider.
 *
 * Fail-closed: in `NODE_ENV=production` the constructor throws if
 * required config is missing for the chosen mode, so an operator can
 * never accidentally boot a prod install with `SECRETS_PROVIDER=cyberark`
 * but no credentials. In dev/CI, missing config falls back to env so
 * unit tests don't have to mock the whole credential flow.
 */
export type CyberArkMode = "ccp" | "conjur";

export interface CyberArkProviderConfig {
  mode: CyberArkMode;
  /** Production-only fail-closed check. Default: NODE_ENV === "production". */
  failClosed?: boolean;

  // CCP mode
  /** e.g. https://ccp.example.internal */
  ccpUrl?: string;
  ccpAppId?: string;
  ccpSafe?: string;
  /** Optional folder/object prefix prepended to the secret name. */
  ccpObjectPrefix?: string;
  ccpClientCertPath?: string;
  ccpClientKeyPath?: string;
  /** Optional CA bundle path used to verify the CCP server cert. */
  ccpCaPath?: string;

  // Conjur mode
  /** e.g. https://conjur.example.internal */
  conjurUrl?: string;
  /** Conjur account name. */
  conjurAccount?: string;
  /** e.g. "host/vizshift-app" */
  conjurHostId?: string;
  /** API key issued for the host identity. */
  conjurApiKey?: string;
  /** Optional variable-id prefix. */
  conjurVariablePrefix?: string;

  /** Poll interval ms for rotation detection. Default 60_000. */
  pollMs?: number;
  /** Conjur access-token TTL ms (re-login after this). Default 7 min (token TTL is 8 min). */
  conjurTokenTtlMs?: number;
  /** Override fetch (for tests). */
  fetchImpl?: typeof fetch;
  /** Override undici dispatcher (for CCP mTLS in tests / non-default agent). */
  dispatcher?: unknown;
}

interface ConjurLogin {
  token: string;
  acquiredAt: number;
}

export class CyberArkProvider implements SecretsProvider {
  readonly name = "cyberark" as const;
  private readonly cfg: CyberArkProviderConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly pollMs: number;
  private readonly conjurTokenTtlMs: number;
  private readonly fallback = new EnvProvider();
  private readonly enabled: boolean;

  private dispatcher: unknown | null;
  private dispatcherPromise: Promise<unknown> | null = null;
  private conjurLogin: ConjurLogin | null = null;
  private cache = new Map<string, SecretValue>();
  private callbacks = new Map<string, Set<RotationCallback>>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(cfg: CyberArkProviderConfig) {
    this.cfg = cfg;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.pollMs = cfg.pollMs ?? 60_000;
    this.conjurTokenTtlMs = cfg.conjurTokenTtlMs ?? 7 * 60_000;
    this.dispatcher = cfg.dispatcher ?? null;

    const failClosed = cfg.failClosed ?? process.env.NODE_ENV === "production";
    const missing = this.validateConfig();
    if (missing.length > 0) {
      const msg =
        `CyberArkProvider (${cfg.mode}) missing required config: ${missing.join(", ")}. ` +
        "See docs/secrets.md §CyberArk and operator-handoff §2.4.";
      if (failClosed) {
        throw new Error(msg);
      }
      // eslint-disable-next-line no-console
      console.warn(`[secrets/cyberark] ${msg} Falling back to env (dev/CI only).`);
      this.enabled = false;
    } else {
      this.enabled = true;
    }
  }

  private validateConfig(): string[] {
    const m: string[] = [];
    if (this.cfg.mode === "ccp") {
      if (!this.cfg.ccpUrl) m.push("CYBERARK_CCP_URL");
      if (!this.cfg.ccpAppId) m.push("CYBERARK_CCP_APP_ID");
      if (!this.cfg.ccpSafe) m.push("CYBERARK_CCP_SAFE");
      if (!this.cfg.ccpClientCertPath) m.push("CYBERARK_CCP_CLIENT_CERT_PATH");
      if (!this.cfg.ccpClientKeyPath) m.push("CYBERARK_CCP_CLIENT_KEY_PATH");
    } else if (this.cfg.mode === "conjur") {
      if (!this.cfg.conjurUrl) m.push("CYBERARK_CONJUR_URL");
      if (!this.cfg.conjurAccount) m.push("CYBERARK_CONJUR_ACCOUNT");
      if (!this.cfg.conjurHostId) m.push("CYBERARK_CONJUR_HOST_ID");
      if (!this.cfg.conjurApiKey) m.push("CYBERARK_CONJUR_API_KEY");
    } else {
      m.push(`unknown CYBERARK_MODE='${(this.cfg as { mode: string }).mode}'`);
    }
    return m;
  }

  /** Lazily build an undici Agent with the CCP client cert + key + CA. */
  private async ensureMtlsDispatcher(): Promise<unknown> {
    if (this.dispatcher) return this.dispatcher;
    if (this.dispatcherPromise) return this.dispatcherPromise;
    this.dispatcherPromise = (async () => {
      const fs = await import("node:fs/promises");
      const undici = await import("undici");
      const cert = await fs.readFile(this.cfg.ccpClientCertPath!, "utf8");
      const key = await fs.readFile(this.cfg.ccpClientKeyPath!, "utf8");
      const ca = this.cfg.ccpCaPath
        ? await fs.readFile(this.cfg.ccpCaPath, "utf8")
        : undefined;
      const agent = new undici.Agent({ connect: { cert, key, ca } });
      this.dispatcher = agent;
      return agent;
    })();
    return this.dispatcherPromise;
  }

  private async readCcpOnce(name: string): Promise<SecretValue | null> {
    const object = (this.cfg.ccpObjectPrefix ?? "") + name;
    const url =
      `${this.cfg.ccpUrl!.replace(/\/+$/, "")}/AIMWebService/api/Accounts?` +
      `AppID=${encodeURIComponent(this.cfg.ccpAppId!)}` +
      `&Safe=${encodeURIComponent(this.cfg.ccpSafe!)}` +
      `&Object=${encodeURIComponent(object)}`;
    const dispatcher = await this.ensureMtlsDispatcher();
    const init: RequestInit & { dispatcher?: unknown } = {
      method: "GET",
      headers: { Accept: "application/json" },
      dispatcher,
    };
    const res = await this.fetchImpl(url, init);
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CyberArk CCP read ${name} failed: HTTP ${res.status} ${body}`);
    }
    const json = (await res.json()) as {
      Content?: string;
      Version?: number | string;
      LastSuccessChangeDateTime?: string;
    };
    if (typeof json.Content !== "string" || json.Content === "") return null;
    const version =
      json.Version != null
        ? String(json.Version)
        : json.LastSuccessChangeDateTime ?? null;
    return { value: json.Content, version, leaseTtl: null, source: "cyberark" };
  }

  private async ensureConjurLogin(): Promise<string> {
    if (
      this.conjurLogin &&
      Date.now() - this.conjurLogin.acquiredAt < this.conjurTokenTtlMs
    ) {
      return this.conjurLogin.token;
    }
    const url =
      `${this.cfg.conjurUrl!.replace(/\/+$/, "")}/authn/` +
      `${encodeURIComponent(this.cfg.conjurAccount!)}/` +
      `${encodeURIComponent(this.cfg.conjurHostId!)}/authenticate`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain", Accept: "base64" },
      body: this.cfg.conjurApiKey!,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CyberArk Conjur authn failed: HTTP ${res.status} ${body}`);
    }
    const token = (await res.text()).trim();
    if (!token) throw new Error("CyberArk Conjur authn: empty token in response");
    this.conjurLogin = { token, acquiredAt: Date.now() };
    return token;
  }

  private async readConjurOnce(name: string): Promise<SecretValue | null> {
    const token = await this.ensureConjurLogin();
    const variableId = (this.cfg.conjurVariablePrefix ?? "") + name;
    const url =
      `${this.cfg.conjurUrl!.replace(/\/+$/, "")}/secrets/` +
      `${encodeURIComponent(this.cfg.conjurAccount!)}/variable/` +
      `${encodeURIComponent(variableId)}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Token token="${token}"` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CyberArk Conjur read ${name} failed: HTTP ${res.status} ${body}`);
    }
    const value = await res.text();
    // Conjur doesn't return the variable version on the secrets read;
    // hash the value so rotation is still detectable across polls.
    const { createHash } = await import("node:crypto");
    const version = createHash("sha256").update(value).digest("hex").slice(0, 16);
    return { value, version, leaseTtl: this.conjurTokenTtlMs / 1000, source: "cyberark" };
  }

  private async readOnce(name: string): Promise<SecretValue | null> {
    if (this.cfg.mode === "ccp") return this.readCcpOnce(name);
    return this.readConjurOnce(name);
  }

  async get(name: string): Promise<SecretValue | null> {
    if (!this.enabled) return this.fallback.get(name);
    const fresh = await this.readOnce(name);
    if (fresh) {
      const prev = this.cache.get(name);
      this.cache.set(name, fresh);
      if (prev && prev.version !== fresh.version) {
        await this.dispatchRotation(name, fresh);
      }
    } else {
      this.cache.delete(name);
    }
    return fresh;
  }

  async getMany(names: string[]): Promise<Record<string, SecretValue | null>> {
    const out: Record<string, SecretValue | null> = {};
    for (const n of names) out[n] = await this.get(n);
    return out;
  }

  onRotate(name: string, cb: RotationCallback): () => void {
    if (!this.enabled) return this.fallback.onRotate(name, cb);
    let bucket = this.callbacks.get(name);
    if (!bucket) {
      bucket = new Set();
      this.callbacks.set(name, bucket);
    }
    bucket.add(cb);
    if (!this.pollTimer) this.startPolling();
    return () => bucket!.delete(cb);
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.refreshSubscribed().catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[secrets/cyberark] poll cycle failed:", err);
      });
    }, this.pollMs);
    this.pollTimer.unref?.();
  }

  /** Test-friendly forced renewal pass over every subscribed secret. */
  async refreshSubscribed(): Promise<void> {
    for (const name of Array.from(this.callbacks.keys())) {
      try {
        const fresh = await this.readOnce(name);
        if (!fresh) continue;
        const prev = this.cache.get(name);
        this.cache.set(name, fresh);
        if (!prev || prev.version !== fresh.version) {
          await this.dispatchRotation(name, fresh);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[secrets/cyberark] refresh ${name} failed:`, err);
      }
    }
  }

  private async dispatchRotation(name: string, value: SecretValue): Promise<void> {
    const bucket = this.callbacks.get(name);
    if (bucket) {
      for (const cb of Array.from(bucket)) {
        try {
          await cb(value);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error(`[secrets/cyberark] rotation callback for ${name} failed:`, err);
        }
      }
    }
    try {
      const { appendAuditLog } = await import("../../audit/chain");
      await appendAuditLog({
        jobId: null,
        action: "secret_rotated",
        details: { name, provider: this.name, version: value.version },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: null,
      });
    } catch {
      // Audit-chain hiccup must never wedge a rotation; logged above.
    }
  }

  async shutdown(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Module-level singleton + sync cache
// ──────────────────────────────────────────────────────────────────
let activeProvider: SecretsProvider | null = null;
const syncCache = new Map<string, string>();
// Names that `bootSecrets()` was asked to manage. Recorded up front (before
// the load attempt) so that even a fail-closed boot that throws mid-list still
// marks the name as managed — `getSecretSync()` uses this to refuse a silent
// env fallback for managed secrets in production (Task #160 fail-closed).
const managedNames = new Set<string>();

/** Returns the active provider, constructing it on first call. */
export function getSecretsProvider(): SecretsProvider {
  if (activeProvider) return activeProvider;
  const choice = (process.env.SECRETS_PROVIDER ?? "env").toLowerCase();
  if (choice === "vault") {
    activeProvider = new VaultProvider({
      addr: process.env.VAULT_ADDR ?? "",
      roleId: process.env.VAULT_APPROLE_ROLE_ID ?? "",
      secretId: process.env.VAULT_APPROLE_SECRET_ID ?? "",
      mount: process.env.VAULT_KV_MOUNT,
      pathPrefix: process.env.VAULT_KV_PREFIX,
      pollMs: process.env.VAULT_POLL_MS
        ? parseInt(process.env.VAULT_POLL_MS, 10)
        : undefined,
    });
  } else if (choice === "cyberark") {
    const mode = ((process.env.CYBERARK_MODE ?? "ccp").toLowerCase() === "conjur"
      ? "conjur"
      : "ccp") as CyberArkMode;
    activeProvider = new CyberArkProvider({
      mode,
      ccpUrl: process.env.CYBERARK_CCP_URL,
      ccpAppId: process.env.CYBERARK_CCP_APP_ID,
      ccpSafe: process.env.CYBERARK_CCP_SAFE,
      ccpObjectPrefix: process.env.CYBERARK_CCP_OBJECT_PREFIX,
      ccpClientCertPath: process.env.CYBERARK_CCP_CLIENT_CERT_PATH,
      ccpClientKeyPath: process.env.CYBERARK_CCP_CLIENT_KEY_PATH,
      ccpCaPath: process.env.CYBERARK_CCP_CA_PATH,
      conjurUrl: process.env.CYBERARK_CONJUR_URL,
      conjurAccount: process.env.CYBERARK_CONJUR_ACCOUNT,
      conjurHostId: process.env.CYBERARK_CONJUR_HOST_ID,
      conjurApiKey: process.env.CYBERARK_CONJUR_API_KEY,
      conjurVariablePrefix: process.env.CYBERARK_CONJUR_VARIABLE_PREFIX,
      pollMs: process.env.CYBERARK_POLL_MS
        ? parseInt(process.env.CYBERARK_POLL_MS, 10)
        : undefined,
    });
  } else if (choice === "env") {
    activeProvider = new EnvProvider();
  } else {
    // Fail-closed on typos: a misspelled provider name silently falling
    // back to plain env vars would defeat the site's vault/CyberArk
    // deployment without any signal (same posture as the CyberArk
    // missing-config guard above).
    const msg = `Unknown SECRETS_PROVIDER "${choice}". Expected env | vault | cyberark.`;
    if (process.env.NODE_ENV === "production") {
      throw new Error(msg);
    }
    // eslint-disable-next-line no-console
    console.warn(`[secrets] ${msg} Falling back to env (dev/CI only).`);
    activeProvider = new EnvProvider();
  }
  return activeProvider;
}

/**
 * Prime the sync cache for the named secrets and start renewal. Call
 * once at boot before any sync consumer runs.
 */
export async function bootSecrets(names: string[]): Promise<void> {
  const provider = getSecretsProvider();
  const choice = (process.env.SECRETS_PROVIDER ?? "env").toLowerCase();
  // Fail-closed in production for any non-env provider: an operator
  // who explicitly selected vault/cyberark must never silently
  // degrade to .env on cert/auth/network failure or on a missing key.
  // Honors G7 "secrets never in code/logs" — if the secret manager
  // is down, the right answer is to refuse boot, not paper over it.
  const failClosed = process.env.NODE_ENV === "production" && choice !== "env";
  for (const name of names) {
    // Record the managed name before attempting the load so a fail-closed
    // throw below still leaves `getSecretSync()` aware this is a managed
    // secret (and therefore must not silently fall back to .env).
    managedNames.add(name);
    let v: SecretValue | null = null;
    let providerError: Error | null = null;
    try {
      v = await provider.get(name);
    } catch (err) {
      providerError = err as Error;
      // eslint-disable-next-line no-console
      console.error(
        `[secrets/boot] provider.get(${name}) failed: ${providerError.message}`,
      );
    }
    if (failClosed && providerError) {
      throw new Error(
        `[secrets/boot] SECRETS_PROVIDER=${choice} failed for "${name}" in production (fail-closed): ${providerError.message}`,
      );
    }
    if (v) {
      syncCache.set(name, v.value);
    } else if (failClosed) {
      // Provider returned null in production — refuse to silently
      // fall through to .env. Operator must populate the secret in
      // the configured backend.
      throw new Error(
        `[secrets/boot] SECRETS_PROVIDER=${choice} returned no value for "${name}" in production (fail-closed); refusing env fallback`,
      );
    } else if (process.env[name]) {
      // Dev/CI or SECRETS_PROVIDER=env: fall through to env so
      // installs can mix sources during a Vault/CyberArk rollout.
      syncCache.set(name, process.env[name]!);
    }
    // Mirror rotations into the sync cache so consumers that read
    // `getSecretSync()` see fresh values without restarting.
    try {
      provider.onRotate(name, (next) => {
        syncCache.set(name, next.value);
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        `[secrets/boot] provider.onRotate(${name}) failed: ${(err as Error).message}`,
      );
    }
  }
}

/** Synchronous read from the cache populated by `bootSecrets`. */
export function getSecretSync(name: string): string | null {
  if (syncCache.has(name)) return syncCache.get(name)!;
  // Fail-closed (Task #160): in production with a non-env provider, a managed
  // secret absent from the cache means `bootSecrets()` never primed it (the
  // provider errored or returned no value, so boot threw). Refuse to silently
  // fall through to .env for that secret — mirroring bootSecrets' fail-closed
  // policy and honoring G7. This only fires on a cache miss, so a healthy
  // production install (where boot primed every managed secret) is unaffected;
  // config tunables never passed to bootSecrets, plus dev/CI/env-provider
  // installs, still fall back to env below.
  const choice = (process.env.SECRETS_PROVIDER ?? "env").toLowerCase();
  const failClosed = process.env.NODE_ENV === "production" && choice !== "env";
  if (failClosed && managedNames.has(name)) return null;
  // Cache miss: fall through to env so call sites that boot before
  // `bootSecrets()` runs (e.g. test setup files) still work.
  return process.env[name] ?? null;
}

/**
 * Boot-time programmatic secret injection — the sanctioned seam for the
 * local (SQLite) zero-config boot to publish its auto-minted
 * SESSION_SECRET so every consumer (session middleware, production
 * validation gate) reads one consistent value through getSecretSync.
 * Never overwrites an operator-provided value. Writes ONLY the provider's
 * sync cache — never process.env. getSecretSync checks the cache first,
 * so every sanctioned consumer sees the value, while keeping the minted
 * secret out of the environment (away from dependency/diagnostic code
 * that dumps or forwards env).
 */
export function primeBootSecret(name: string, value: string): void {
  if (getSecretSync(name)) return;
  syncCache.set(name, value);
}

// ──────────────────────────────────────────────────────────────────
// Boot-time validation
// ──────────────────────────────────────────────────────────────────
export interface SecretsValidationIssue {
  name: string;
  reason: string;
}

export function validateProductionSecrets(): SecretsValidationIssue[] {
  const issues: SecretsValidationIssue[] = [];
  const deploymentProfile = (process.env.DEPLOYMENT_PROFILE ?? "").trim().toLowerCase();

  // Task #569 — the Helm chart supplies deployment facts that let the
  // application reject unsafe production storage topology at runtime. Keep
  // this independent of NODE_ENV: a mislabeled Kubernetes process must not
  // bypass the chart's production posture, while traditional single-host
  // installs (which do not set DEPLOYMENT_PROFILE) retain their existing
  // behavior.
  if (deploymentProfile === "production") {
    const imageDigest = (process.env.RELEASE_IMAGE_DIGEST ?? "").trim();
    if (!/^sha256:[0-9a-f]{64}$/.test(imageDigest)) {
      issues.push({
        name: "RELEASE_IMAGE_DIGEST",
        reason:
          "must be an immutable image digest in the form 'sha256:' followed by exactly 64 lowercase hexadecimal characters for the production deployment profile",
      });
    }

    const replicaValues = [
      ["DEPLOYMENT_WEB_REPLICAS", process.env.DEPLOYMENT_WEB_REPLICAS],
      ["DEPLOYMENT_WORKER_REPLICAS", process.env.DEPLOYMENT_WORKER_REPLICAS],
    ] as const;
    for (const [name, rawValue] of replicaValues) {
      const value = (rawValue ?? "").trim();
      if (!/^[1-9]\d*$/.test(value)) {
        issues.push({
          name,
          reason:
            "must be set to a base-10 integer greater than or equal to 1 for the production deployment profile",
        });
      }
    }

    const storageDriver = (process.env.STORAGE_DRIVER ?? "").trim().toLowerCase();
    if (storageDriver !== "s3" && storageDriver !== "local") {
      issues.push({
        name: "STORAGE_DRIVER",
        reason:
          "must be set explicitly to 's3' or 'local' for the production deployment profile",
      });
    } else if (storageDriver === "local") {
      if ((process.env.STORAGE_PERSISTENCE_ENABLED ?? "").trim().toLowerCase() !== "true") {
        issues.push({
          name: "STORAGE_PERSISTENCE_ENABLED",
          reason:
            "must be 'true' when STORAGE_DRIVER=local in the production deployment profile; ephemeral local storage is not production-safe",
        });
      }

      if ((process.env.STORAGE_PERSISTENCE_SHARED ?? "").trim().toLowerCase() !== "true") {
        issues.push({
          name: "STORAGE_PERSISTENCE_SHARED",
          reason:
            "must be 'true' when STORAGE_DRIVER=local; web and worker are independently scheduled pods and require one shared RWX volume",
        });
      }
      const requiredAcknowledgement =
        "I understand local storage requires a shared RWX volume and accept the operational risk.";
      if (process.env.LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT !== requiredAcknowledgement) {
        issues.push({
          name: "LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT",
          reason:
            `must exactly equal "${requiredAcknowledgement}" whenever STORAGE_DRIVER=local in the production deployment profile`,
        });
      }
    }
  }

  if (process.env.NODE_ENV !== "production") return issues;
  // PORTAL_ONLY=true is the Replit-deployment "download portal" mode
  // (see `.replit` [userenv.production] and `server/middleware/auth.ts`).
  // The portal's *entire purpose* is to be a public landing page that
  // serves the gate-protected source-zip to customer users who know
  // the well-known shared password. In that mode:
  //   * The default gate password "vizshift" is intentional, not a
  //     security regression — it's the agreed handoff value.
  //   * SESSION_SECRET is auto-generated at boot if unset (in-memory
  //     session store, ephemeral by design — see auth.ts).
  //   * MSSQL_CONNECTION_STRING is not needed because no DB-backed
  //     route is reachable.
  // Real on-prem installs MUST leave PORTAL_ONLY unset; the strict
  // checks below then fire as before to satisfy threat-model G7/G9.
  const portalOnly = process.env.PORTAL_ONLY === "true";
  // Local single-user (SQLite) production installs are exempt from the
  // enterprise-shape requirements below: no shared gate (nothing is
  // shared), no SQL Server, and the inline worker is the CORRECT topology
  // for one analyst on one machine. SESSION_SECRET checks still apply —
  // local boots auto-mint a 64-hex-char secret (server/db/sqliteBoot.ts)
  // BEFORE this gate runs. An ambiguous DB config resolves localMode=false
  // so every strict check fires while the DB layer reports the config
  // error precisely.
  let localMode = false;
  try {
    localMode = resolveDbProvider() === "sqlite";
  } catch {
    localMode = false;
  }
  const sessionSecret = getSecretSync("SESSION_SECRET");
  if (!sessionSecret) {
    if (!portalOnly) {
      issues.push({ name: "SESSION_SECRET", reason: "must be set in production" });
    }
  } else if (sessionSecret.length < KEY_LEN_MIN_SESSION) {
    issues.push({
      name: "SESSION_SECRET",
      reason: `must be at least ${KEY_LEN_MIN_SESSION} characters in production (got ${sessionSecret.length})`,
    });
  }
  const gatePw = getSecretSync("SHARED_GATE_PASSWORD");
  if (!portalOnly && !localMode) {
    if (!gatePw || gatePw === DEFAULT_GATE) {
      issues.push({
        name: "SHARED_GATE_PASSWORD",
        reason: "must be set to a non-default value in production",
      });
    } else if (gatePw.length < KEY_LEN_MIN_GATE) {
      issues.push({
        name: "SHARED_GATE_PASSWORD",
        reason: `must be at least ${KEY_LEN_MIN_GATE} characters in production`,
      });
    }
  }
  if (!portalOnly && !localMode) {
    const conn = getSecretSync("MSSQL_CONNECTION_STRING");
    if (!conn) {
      issues.push({
        name: "MSSQL_CONNECTION_STRING",
        reason: "must be set in production (unset PORTAL_ONLY=true to bypass for the download-portal deployment shape)",
      });
    }
    // Task #124: refuse to boot with the in-process worker in
    // production. At hospital scale (200–500 dashboards, multi-
    // thousand-job bursts) the inline worker saturates the web tier
    // and starves API requests. Two production-legal shapes:
    //   • WORKER_MODE=supervised — this process spawns and supervises
    //     the worker as a CHILD process (server/services/
    //     workerSupervisor.ts). Same isolation, zero extra operator
    //     steps — the plug-and-play choice `npm run go-live` writes
    //     for single-host installs.
    //   • WORKER_MODE=external — workers run as their own Deployment
    //     claiming jobs out of the shared MSSQL queue (see
    //     `docs/operations.md` § "Scaling out" and the Helm chart at
    //     `deploy/helm/vizshift/`).
    // PORTAL_ONLY is exempt because the download-portal deployment
    // has no DB and no worker process at all.
    const workerMode = (process.env.WORKER_MODE ?? "").toLowerCase();
    if (workerMode !== "external" && workerMode !== "supervised") {
      issues.push({
        name: "WORKER_MODE",
        reason:
          "must be 'supervised' or 'external' in production — the inline worker saturates the web tier at scale. " +
          "'supervised' runs the worker as a child process the app manages itself (single-host plug-and-play; `npm run go-live` sets this). " +
          "'external' runs workers as a separate Deployment (see docs/operations.md § Scaling out and deploy/helm/vizshift/values.yaml). " +
          `Got: ${workerMode === "" ? "<unset>" : workerMode}`,
      });
    }
  }
  // Task #130's S3 posture applies to ANY production install that opts
  // into S3 storage — including local-mode (SQLite) installs — so it
  // sits outside the enterprise-only block above.
  if (!portalOnly) {
    // Task #130 — refuse to boot when STORAGE_DRIVER=s3 in production
    // without an explicit UPLOAD_MODE choice. The two modes have
    // fundamentally different threat models (server-mediated keeps
    // envelope encryption; presigned_put_with_sse_kms swaps it for
    // bucket-side SSE-KMS that the bucket policy enforces). We do
    // NOT want to silently default — operators must record the
    // choice. See docs/encryption.md § Browser-direct uploads.
    const storageDriver = (process.env.STORAGE_DRIVER ?? "").toLowerCase();
    if (storageDriver === "s3") {
      const uploadMode = (process.env.UPLOAD_MODE ?? "").trim().toLowerCase();
      const allowed = ["server_mediated", "presigned_put_with_sse_kms"];
      if (!allowed.includes(uploadMode)) {
        issues.push({
          name: "UPLOAD_MODE",
          reason:
            "must be set explicitly when STORAGE_DRIVER=s3 in production. " +
            "Choose 'server_mediated' (default-safe; preserves envelope encryption; web pod sees every byte) " +
            "OR 'presigned_put_with_sse_kms' (browser PUTs directly to S3 with SSE-KMS pinned in the signed " +
            "headers AND enforced by the bucket policy at deploy/aws/sse-kms-required-bucket-policy.json). " +
            "See docs/encryption.md § Browser-direct uploads. " +
            `Got: ${uploadMode === "" ? "<unset>" : uploadMode}`,
        });
      }
      if (uploadMode === "presigned_put_with_sse_kms") {
        const keyId = (process.env.S3_SSE_KMS_KEY_ID ?? "").trim();
        if (!keyId) {
          issues.push({
            name: "S3_SSE_KMS_KEY_ID",
            reason:
              "must be set when UPLOAD_MODE=presigned_put_with_sse_kms — the key id is baked into the " +
              "presigned URL's signed headers and referenced by the bucket policy.",
          });
        }
      }
      // Task #130 — server_mediated mode's whole reason for existing is
      // to keep app-layer envelope encryption on every browser upload.
      // If `ENVELOPE_ENCRYPTION_ENABLED` is unset/falsy, the streaming
      // upload path through `writeUpload()` would write plaintext to
      // S3 — silently defeating the design. Refuse to boot. Operators
      // who specifically want bucket-side SSE-KMS instead must pick
      // `UPLOAD_MODE=presigned_put_with_sse_kms` (which has its own
      // bucket-policy + signed-header enforcement).
      if (uploadMode === "server_mediated") {
        const envelopeFlag = (process.env.ENVELOPE_ENCRYPTION_ENABLED ?? "").trim().toLowerCase();
        const truthy = envelopeFlag === "true" || envelopeFlag === "1" || envelopeFlag === "yes";
        if (!truthy) {
          issues.push({
            name: "ENVELOPE_ENCRYPTION_ENABLED",
            reason:
              "must be set to 'true' when UPLOAD_MODE=server_mediated in production — that mode exists " +
              "specifically to keep app-layer envelope encryption on every browser upload, and the " +
              "streaming upload path would otherwise write plaintext to S3. To skip envelope encryption " +
              "and rely on bucket-side SSE-KMS instead, pick UPLOAD_MODE=presigned_put_with_sse_kms.",
          });
        }
      }
    }
  }
  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Test-only helpers
// ──────────────────────────────────────────────────────────────────
export function _setProviderForTest(p: SecretsProvider | null): void {
  activeProvider = p;
}
export function _clearSyncCacheForTest(): void {
  syncCache.clear();
  managedNames.clear();
}
export function _setSyncCacheForTest(name: string, value: string): void {
  syncCache.set(name, value);
}
