import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  EnvProvider,
  VaultProvider,
  CyberArkProvider,
  getSecretsProvider,
  bootSecrets,
  getSecretSync,
  validateProductionSecrets,
  _setProviderForTest,
  _clearSyncCacheForTest,
  _setSyncCacheForTest,
  type SecretsProvider,
} from "./provider";

describe("EnvProvider", () => {
  beforeEach(() => {
    process.env.TEST_SECRET_FOO = "fooval";
    delete process.env.TEST_SECRET_MISSING;
  });
  afterEach(() => {
    delete process.env.TEST_SECRET_FOO;
  });

  it("returns env values with null version + ttl", async () => {
    const p = new EnvProvider();
    const v = await p.get("TEST_SECRET_FOO");
    expect(v).toEqual({
      value: "fooval",
      version: null,
      leaseTtl: null,
      source: "env",
    });
  });

  it("returns null for missing secrets", async () => {
    const p = new EnvProvider();
    expect(await p.get("TEST_SECRET_MISSING")).toBeNull();
  });

  it("getMany batch reads", async () => {
    const p = new EnvProvider();
    const out = await p.getMany(["TEST_SECRET_FOO", "TEST_SECRET_MISSING"]);
    expect(out.TEST_SECRET_FOO?.value).toBe("fooval");
    expect(out.TEST_SECRET_MISSING).toBeNull();
  });

  it("dispatches synthesized rotations to subscribers", async () => {
    const p = new EnvProvider();
    const cb = vi.fn();
    p.onRotate("TEST_SECRET_FOO", cb);
    await p.notifyRotationForTest("TEST_SECRET_FOO");
    expect(cb).toHaveBeenCalledWith(
      expect.objectContaining({ value: "fooval", source: "env" }),
    );
  });

  it("unsubscribe handle stops further dispatches", async () => {
    const p = new EnvProvider();
    const cb = vi.fn();
    const off = p.onRotate("TEST_SECRET_FOO", cb);
    off();
    await p.notifyRotationForTest("TEST_SECRET_FOO");
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("VaultProvider", () => {
  function mockFetch(plan: Array<{ url: RegExp; status: number; body: unknown }>) {
    return vi.fn(async (url: RequestInfo | URL) => {
      const u = typeof url === "string" ? url : url.toString();
      const step = plan.shift();
      if (!step) throw new Error(`unexpected fetch ${u}`);
      if (!step.url.test(u)) {
        throw new Error(`fetch URL mismatch: expected ${step.url} got ${u}`);
      }
      return new Response(JSON.stringify(step.body), { status: step.status });
    }) as unknown as typeof fetch;
  }

  it("constructor refuses without addr/roleId/secretId", () => {
    expect(
      () =>
        new VaultProvider({ addr: "", roleId: "", secretId: "", fetchImpl: fetch }),
    ).toThrow(/requires addr/);
  });

  it("AppRole login then KV-v2 read returns value + version", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/v1\/auth\/approle\/login$/,
        status: 200,
        body: {
          auth: { client_token: "tok-1", lease_duration: 3600, renewable: true },
        },
      },
      {
        url: /\/v1\/secret\/data\/vizshift\/SESSION_SECRET$/,
        status: 200,
        body: {
          data: { data: { value: "vault-session-secret" }, metadata: { version: 7 } },
        },
      },
    ]);
    const p = new VaultProvider({
      addr: "https://vault.test",
      roleId: "role",
      secretId: "secret",
      fetchImpl,
    });
    const v = await p.get("SESSION_SECRET");
    expect(v).toEqual({
      value: "vault-session-secret",
      version: "7",
      leaseTtl: 3600,
      source: "vault",
    });
  });

  it("404 from KV returns null", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/login$/,
        status: 200,
        body: { auth: { client_token: "t", lease_duration: 60, renewable: true } },
      },
      { url: /\/v1\/secret\/data\//, status: 404, body: {} },
    ]);
    const p = new VaultProvider({
      addr: "https://vault.test",
      roleId: "r",
      secretId: "s",
      fetchImpl,
    });
    expect(await p.get("UNSET")).toBeNull();
  });

  it("HTTP error from login surfaces with body", async () => {
    const fetchImpl = mockFetch([
      { url: /\/login$/, status: 403, body: { errors: ["forbidden"] } },
    ]);
    const p = new VaultProvider({
      addr: "https://vault.test",
      roleId: "r",
      secretId: "s",
      fetchImpl,
    });
    await expect(p.get("ANY")).rejects.toThrow(/Vault AppRole login failed: HTTP 403/);
  });

  it("dispatches onRotate when KV version changes between refreshes", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/login$/,
        status: 200,
        body: { auth: { client_token: "t", lease_duration: 3600, renewable: true } },
      },
      {
        url: /SESSION_SECRET$/,
        status: 200,
        body: { data: { data: { value: "v1" }, metadata: { version: 1 } } },
      },
      {
        url: /SESSION_SECRET$/,
        status: 200,
        body: { data: { data: { value: "v2" }, metadata: { version: 2 } } },
      },
    ]);
    const p = new VaultProvider({
      addr: "https://vault.test",
      roleId: "r",
      secretId: "s",
      fetchImpl,
      pollMs: 9_999_999,
    });
    const cb = vi.fn();
    p.onRotate("SESSION_SECRET", cb);
    await p.get("SESSION_SECRET");
    await p.refreshSubscribed();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(
      expect.objectContaining({ value: "v2", version: "2" }),
    );
    await p.shutdown();
  });

  it("does NOT fire rotation when version is unchanged", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/login$/,
        status: 200,
        body: { auth: { client_token: "t", lease_duration: 3600, renewable: true } },
      },
      {
        url: /\/SECRET_X$/,
        status: 200,
        body: { data: { data: { value: "same" }, metadata: { version: 5 } } },
      },
      {
        url: /\/SECRET_X$/,
        status: 200,
        body: { data: { data: { value: "same" }, metadata: { version: 5 } } },
      },
    ]);
    const p = new VaultProvider({
      addr: "https://vault.test",
      roleId: "r",
      secretId: "s",
      fetchImpl,
      pollMs: 9_999_999,
    });
    const cb = vi.fn();
    p.onRotate("SECRET_X", cb);
    await p.get("SECRET_X");
    await p.refreshSubscribed();
    expect(cb).not.toHaveBeenCalled();
    await p.shutdown();
  });
});

describe("CyberArkProvider", () => {
  function mockFetch(plan: Array<{ url: RegExp; status: number; body: unknown }>) {
    return vi.fn(async (url: RequestInfo | URL) => {
      const u = typeof url === "string" ? url : url.toString();
      const step = plan.shift();
      if (!step) throw new Error(`unexpected fetch ${u}`);
      if (!step.url.test(u)) {
        throw new Error(`fetch URL mismatch: expected ${step.url} got ${u}`);
      }
      const body =
        typeof step.body === "string" ? step.body : JSON.stringify(step.body);
      return new Response(body, { status: step.status });
    }) as unknown as typeof fetch;
  }

  it("constructor fails closed in production when CCP config incomplete", () => {
    const orig = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(
        () =>
          new CyberArkProvider({
            mode: "ccp",
            fetchImpl: fetch,
            dispatcher: {},
          }),
      ).toThrow(/missing required config/);
    } finally {
      process.env.NODE_ENV = orig;
    }
  });

  it("constructor fails closed in production when Conjur config incomplete", () => {
    const orig = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(
        () =>
          new CyberArkProvider({ mode: "conjur", fetchImpl: fetch }),
      ).toThrow(/missing required config/);
    } finally {
      process.env.NODE_ENV = orig;
    }
  });

  it("dev-mode falls back to env when config is incomplete", async () => {
    process.env.TEST_CA = "ca-val";
    const p = new CyberArkProvider({ mode: "ccp", failClosed: false });
    const v = await p.get("TEST_CA");
    expect(v?.value).toBe("ca-val");
    delete process.env.TEST_CA;
  });

  it("CCP read returns Content + Version", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/AIMWebService\/api\/Accounts\?AppID=vizshift&Safe=app&Object=SESSION_SECRET$/,
        status: 200,
        body: { Content: "ccp-secret-value", Version: 4 },
      },
    ]);
    const p = new CyberArkProvider({
      mode: "ccp",
      ccpUrl: "https://ccp.test",
      ccpAppId: "vizshift",
      ccpSafe: "app",
      ccpClientCertPath: "/dev/null",
      ccpClientKeyPath: "/dev/null",
      fetchImpl,
      dispatcher: {},
    });
    const v = await p.get("SESSION_SECRET");
    expect(v).toEqual({
      value: "ccp-secret-value",
      version: "4",
      leaseTtl: null,
      source: "cyberark",
    });
  });

  it("CCP 404 returns null", async () => {
    const fetchImpl = mockFetch([
      { url: /\/AIMWebService\/api\/Accounts/, status: 404, body: {} },
    ]);
    const p = new CyberArkProvider({
      mode: "ccp",
      ccpUrl: "https://ccp.test",
      ccpAppId: "x",
      ccpSafe: "y",
      ccpClientCertPath: "/dev/null",
      ccpClientKeyPath: "/dev/null",
      fetchImpl,
      dispatcher: {},
    });
    expect(await p.get("MISSING")).toBeNull();
  });

  it("CCP HTTP error surfaces with body", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/AIMWebService\/api\/Accounts/,
        status: 500,
        body: { ErrorMsg: "boom" },
      },
    ]);
    const p = new CyberArkProvider({
      mode: "ccp",
      ccpUrl: "https://ccp.test",
      ccpAppId: "x",
      ccpSafe: "y",
      ccpClientCertPath: "/dev/null",
      ccpClientKeyPath: "/dev/null",
      fetchImpl,
      dispatcher: {},
    });
    await expect(p.get("ANY")).rejects.toThrow(/CCP read ANY failed: HTTP 500/);
  });

  it("Conjur authenticate then secret read returns value + hashed version", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/authn\/myorg\/host%2Fvizshift-app\/authenticate$/,
        status: 200,
        body: "ZXlKaGJHY2lPaUpJVXpJMU5pSjkuLi4=",
      },
      {
        url: /\/secrets\/myorg\/variable\/vizshift%2FSESSION_SECRET$/,
        status: 200,
        body: "conjur-secret-value",
      },
    ]);
    const p = new CyberArkProvider({
      mode: "conjur",
      conjurUrl: "https://conjur.test",
      conjurAccount: "myorg",
      conjurHostId: "host/vizshift-app",
      conjurApiKey: "api-key",
      conjurVariablePrefix: "vizshift/",
      fetchImpl,
    });
    const v = await p.get("SESSION_SECRET");
    expect(v?.value).toBe("conjur-secret-value");
    expect(v?.source).toBe("cyberark");
    expect(v?.version).toMatch(/^[0-9a-f]{16}$/);
  });

  it("Conjur authn HTTP error surfaces with body", async () => {
    const fetchImpl = mockFetch([
      { url: /\/authenticate$/, status: 401, body: "unauthorized" },
    ]);
    const p = new CyberArkProvider({
      mode: "conjur",
      conjurUrl: "https://conjur.test",
      conjurAccount: "myorg",
      conjurHostId: "host/vizshift-app",
      conjurApiKey: "wrong",
      fetchImpl,
    });
    await expect(p.get("ANY")).rejects.toThrow(/Conjur authn failed: HTTP 401/);
  });

  it("dispatches onRotate when CCP Version changes between refreshes", async () => {
    const fetchImpl = mockFetch([
      {
        url: /\/AIMWebService\/api\/Accounts/,
        status: 200,
        body: { Content: "v1", Version: 1 },
      },
      {
        url: /\/AIMWebService\/api\/Accounts/,
        status: 200,
        body: { Content: "v2", Version: 2 },
      },
    ]);
    const p = new CyberArkProvider({
      mode: "ccp",
      ccpUrl: "https://ccp.test",
      ccpAppId: "x",
      ccpSafe: "y",
      ccpClientCertPath: "/dev/null",
      ccpClientKeyPath: "/dev/null",
      fetchImpl,
      dispatcher: {},
      pollMs: 9_999_999,
    });
    const cb = vi.fn();
    p.onRotate("S", cb);
    await p.get("S");
    await p.refreshSubscribed();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(
      expect.objectContaining({ value: "v2", version: "2" }),
    );
    await p.shutdown();
  });
});

describe("bootSecrets + getSecretSync", () => {
  beforeEach(() => {
    _setProviderForTest(null);
    _clearSyncCacheForTest();
    process.env.SECRETS_PROVIDER = "env";
    process.env.TEST_BOOT = "boot-val";
  });
  afterEach(() => {
    _setProviderForTest(null);
    _clearSyncCacheForTest();
    delete process.env.SECRETS_PROVIDER;
    delete process.env.TEST_BOOT;
  });

  it("primes the cache from env", async () => {
    await bootSecrets(["TEST_BOOT"]);
    expect(getSecretSync("TEST_BOOT")).toBe("boot-val");
  });

  it("falls through to process.env on cache miss", () => {
    process.env.LATE_BOUND = "x";
    expect(getSecretSync("LATE_BOUND")).toBe("x");
    delete process.env.LATE_BOUND;
  });

  it("getSecretsProvider returns a singleton", () => {
    const a = getSecretsProvider();
    const b = getSecretsProvider();
    expect(a).toBe(b);
  });

  describe("unknown SECRETS_PROVIDER value — fail-closed in production", () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origChoice = process.env.SECRETS_PROVIDER;
    afterEach(() => {
      if (origNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = origNodeEnv;
      if (origChoice === undefined) delete process.env.SECRETS_PROVIDER;
      else process.env.SECRETS_PROVIDER = origChoice;
      _setProviderForTest(null);
      _clearSyncCacheForTest();
    });

    it("throws in production on a mistyped provider name instead of silently using env", () => {
      process.env.NODE_ENV = "production";
      process.env.SECRETS_PROVIDER = "cybrark"; // typo — must NOT fail open
      _setProviderForTest(null);
      expect(() => getSecretsProvider()).toThrow(/Unknown SECRETS_PROVIDER/);
    });

    it("warns and falls back to env in dev for an unknown provider name", () => {
      process.env.NODE_ENV = "development";
      process.env.SECRETS_PROVIDER = "not-a-real-provider";
      _setProviderForTest(null);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        expect(getSecretsProvider().name).toBe("env");
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("Unknown SECRETS_PROVIDER"),
        );
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe("Task #160 — fail-closed in production for non-env providers", () => {
    const origNodeEnv = process.env.NODE_ENV;
    afterEach(() => {
      if (origNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = origNodeEnv;
      _setProviderForTest(null);
      _clearSyncCacheForTest();
    });

    it("throws on provider error when SECRETS_PROVIDER=cyberark in production (no silent env fallback)", async () => {
      process.env.NODE_ENV = "production";
      process.env.SECRETS_PROVIDER = "cyberark";
      process.env.SECRET_X = "from-env-should-not-leak";
      const failing: SecretsProvider = {
        name: "cyberark",
        async get() {
          throw new Error("CCP unreachable: ECONNREFUSED");
        },
        async getMany() {
          throw new Error("CCP unreachable: ECONNREFUSED");
        },
        onRotate() {
          return () => {};
        },
      };
      _setProviderForTest(failing);
      _clearSyncCacheForTest();
      await expect(bootSecrets(["SECRET_X"])).rejects.toThrow(/fail-closed/i);
      expect(getSecretSync("SECRET_X")).not.toBe("from-env-should-not-leak");
      delete process.env.SECRET_X;
    });

    it("throws on null provider value when SECRETS_PROVIDER=vault in production (no silent env fallback)", async () => {
      process.env.NODE_ENV = "production";
      process.env.SECRETS_PROVIDER = "vault";
      process.env.SECRET_Y = "from-env-should-not-leak";
      const empty: SecretsProvider = {
        name: "vault",
        async get() {
          return null;
        },
        async getMany() {
          return {};
        },
        onRotate() {
          return () => {};
        },
      };
      _setProviderForTest(empty);
      _clearSyncCacheForTest();
      await expect(bootSecrets(["SECRET_Y"])).rejects.toThrow(
        /returned no value.*production/i,
      );
      expect(getSecretSync("SECRET_Y")).not.toBe("from-env-should-not-leak");
      delete process.env.SECRET_Y;
    });

    it("still falls back to env in dev when SECRETS_PROVIDER=cyberark and provider errors (CI ergonomics preserved)", async () => {
      process.env.NODE_ENV = "development";
      process.env.SECRETS_PROVIDER = "cyberark";
      process.env.SECRET_Z = "dev-fallback";
      const failing: SecretsProvider = {
        name: "cyberark",
        async get() {
          throw new Error("CCP not reachable in dev");
        },
        async getMany() {
          throw new Error("CCP not reachable in dev");
        },
        onRotate() {
          return () => {};
        },
      };
      _setProviderForTest(failing);
      _clearSyncCacheForTest();
      await bootSecrets(["SECRET_Z"]);
      expect(getSecretSync("SECRET_Z")).toBe("dev-fallback");
      delete process.env.SECRET_Z;
    });
  });
});

describe("validateProductionSecrets", () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origPortalOnly = process.env.PORTAL_ONLY;
  const origWorkerMode = process.env.WORKER_MODE;
  const deploymentEnvNames = [
    "DEPLOYMENT_PROFILE",
    "DEPLOYMENT_WEB_REPLICAS",
    "DEPLOYMENT_WORKER_REPLICAS",
    "STORAGE_PERSISTENCE_ENABLED",
    "STORAGE_PERSISTENCE_SHARED",
    "LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT",
    "RELEASE_IMAGE_DIGEST",
  ] as const;
  const originalDeploymentEnv = new Map(
    deploymentEnvNames.map((name) => [name, process.env[name]]),
  );
  beforeEach(() => {
    _clearSyncCacheForTest();
    delete process.env.PORTAL_ONLY;
    for (const name of deploymentEnvNames) delete process.env[name];
    // Default to the production-shaped value so tests that focus on
    // OTHER secrets don't trip the Task #124 worker-mode guard. The
    // dedicated worker-mode tests below override this explicitly.
    process.env.WORKER_MODE = "external";
  });
  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    if (origPortalOnly === undefined) delete process.env.PORTAL_ONLY;
    else process.env.PORTAL_ONLY = origPortalOnly;
    if (origWorkerMode === undefined) delete process.env.WORKER_MODE;
    else process.env.WORKER_MODE = origWorkerMode;
    for (const name of deploymentEnvNames) {
      const original = originalDeploymentEnv.get(name);
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    }
    _clearSyncCacheForTest();
  });

  it("returns no issues outside production", () => {
    process.env.NODE_ENV = "development";
    expect(validateProductionSecrets()).toEqual([]);
  });

  it("flags missing/short SESSION_SECRET in production", () => {
    process.env.NODE_ENV = "production";
    _setSyncCacheForTest("SESSION_SECRET", "short");
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    const issues = validateProductionSecrets();
    expect(issues.find((i) => i.name === "SESSION_SECRET")).toBeDefined();
  });

  it("flags default gate password in production", () => {
    process.env.NODE_ENV = "production";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "vizshift");
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    const issues = validateProductionSecrets();
    expect(issues.find((i) => i.name === "SHARED_GATE_PASSWORD")).toBeDefined();
  });

  it("flags short gate password in production", () => {
    process.env.NODE_ENV = "production";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "shorty");
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    const issues = validateProductionSecrets();
    expect(issues.find((i) => i.name === "SHARED_GATE_PASSWORD")).toBeDefined();
  });

  it("flags missing MSSQL_CONNECTION_STRING in production", () => {
    process.env.NODE_ENV = "production";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    // test-setup loads .env (as on-prem installs have), so the connection
    // string may be ambient in process.env — make "missing" explicit here.
    const orig = process.env.MSSQL_CONNECTION_STRING;
    delete process.env.MSSQL_CONNECTION_STRING;
    try {
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "MSSQL_CONNECTION_STRING")).toBeDefined();
    } finally {
      if (orig !== undefined) process.env.MSSQL_CONNECTION_STRING = orig;
    }
  });

  it("returns no issues when all secrets are healthy", () => {
    process.env.NODE_ENV = "production";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x;Database=q");
    expect(validateProductionSecrets()).toEqual([]);
  });

  it("PORTAL_ONLY=true bypasses MSSQL_CONNECTION_STRING requirement (Replit download-portal deployment shape)", () => {
    process.env.NODE_ENV = "production";
    process.env.PORTAL_ONLY = "true";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    expect(validateProductionSecrets()).toEqual([]);
  });

  it("PORTAL_ONLY=true allows the default 'vizshift' gate password (well-known handoff value)", () => {
    process.env.NODE_ENV = "production";
    process.env.PORTAL_ONLY = "true";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "vizshift");
    expect(validateProductionSecrets()).toEqual([]);
  });

  it("PORTAL_ONLY=true allows missing SESSION_SECRET (auto-generated at boot in auth.ts)", () => {
    process.env.NODE_ENV = "production";
    process.env.PORTAL_ONLY = "true";
    const origSession = process.env.SESSION_SECRET;
    const origGate = process.env.SHARED_GATE_PASSWORD;
    delete process.env.SESSION_SECRET;
    delete process.env.SHARED_GATE_PASSWORD;
    try {
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "SESSION_SECRET")).toBeUndefined();
      expect(issues.find((i) => i.name === "SHARED_GATE_PASSWORD")).toBeUndefined();
      expect(issues.find((i) => i.name === "MSSQL_CONNECTION_STRING")).toBeUndefined();
    } finally {
      if (origSession !== undefined) process.env.SESSION_SECRET = origSession;
      if (origGate !== undefined) process.env.SHARED_GATE_PASSWORD = origGate;
    }
  });

  it("PORTAL_ONLY=true still rejects a SESSION_SECRET that is set but too short", () => {
    process.env.NODE_ENV = "production";
    process.env.PORTAL_ONLY = "true";
    _setSyncCacheForTest("SESSION_SECRET", "short");
    const issues = validateProductionSecrets();
    expect(issues.find((i) => i.name === "SESSION_SECRET")).toBeDefined();
  });

  describe("Task #569 — production deployment storage posture", () => {
    const acknowledgement =
      "I understand local storage requires a shared RWX volume and accept the operational risk.";

    function setHealthyProductionDeployment(storageDriver: "s3" | "local"): void {
      process.env.NODE_ENV = "production";
      process.env.DEPLOYMENT_PROFILE = "production";
      process.env.DEPLOYMENT_WEB_REPLICAS = "1";
      process.env.DEPLOYMENT_WORKER_REPLICAS = "1";
      process.env.RELEASE_IMAGE_DIGEST = `sha256:${"a".repeat(64)}`;
      process.env.STORAGE_DRIVER = storageDriver;
      process.env.WORKER_MODE = "external";
      _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
      _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
      _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x;Database=q");
      if (storageDriver === "s3") {
        process.env.UPLOAD_MODE = "server_mediated";
        process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      } else {
        process.env.STORAGE_PERSISTENCE_ENABLED = "true";
        process.env.STORAGE_PERSISTENCE_SHARED = "true";
        process.env.LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT = acknowledgement;
      }
    }

    it("rejects a missing release image digest", () => {
      setHealthyProductionDeployment("s3");
      delete process.env.RELEASE_IMAGE_DIGEST;
      const issue = validateProductionSecrets().find((i) => i.name === "RELEASE_IMAGE_DIGEST");
      expect(issue).toBeDefined();
      expect(issue!.reason).toMatch(/sha256/);
      expect(issue!.reason).toMatch(/64/);
    });

    it.each([
      "latest",
      `sha256:${"a".repeat(63)}`,
      `sha256:${"g".repeat(64)}`,
      `sha256:${"A".repeat(64)}`,
      `SHA256:${"a".repeat(64)}`,
    ])("rejects malformed release image digest %s", (digest) => {
      setHealthyProductionDeployment("s3");
      process.env.RELEASE_IMAGE_DIGEST = digest;
      expect(
        validateProductionSecrets().find((i) => i.name === "RELEASE_IMAGE_DIGEST"),
      ).toBeDefined();
    });

    it("accepts S3 with the existing upload and encryption posture", () => {
      setHealthyProductionDeployment("s3");
      expect(validateProductionSecrets()).toEqual([]);
    });

    it("accepts shared acknowledged local storage for a single web and worker replica", () => {
      setHealthyProductionDeployment("local");
      expect(validateProductionSecrets()).toEqual([]);
    });

    it("rejects local storage without persistence, sharing, and acknowledgement even at one plus one replicas", () => {
      setHealthyProductionDeployment("local");
      delete process.env.STORAGE_PERSISTENCE_ENABLED;
      delete process.env.STORAGE_PERSISTENCE_SHARED;
      delete process.env.LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT;
      const names = validateProductionSecrets().map((issue) => issue.name);
      expect(names).toContain("STORAGE_PERSISTENCE_ENABLED");
      expect(names).toContain("STORAGE_PERSISTENCE_SHARED");
      expect(names).toContain("LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT");
    });

    it("rejects single web and worker local storage when the acknowledgement is not exact", () => {
      setHealthyProductionDeployment("local");
      process.env.LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT = `${acknowledgement} `;
      expect(
        validateProductionSecrets().find(
          (i) => i.name === "LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT",
        ),
      ).toBeDefined();
    });

    it("accepts shared persistent local storage with the exact risk acknowledgement", () => {
      setHealthyProductionDeployment("local");
      process.env.DEPLOYMENT_WEB_REPLICAS = "2";
      expect(validateProductionSecrets()).toEqual([]);
    });

    it.each(["", "0", "-1", "1.5", "two"])(
      "rejects invalid replica metadata %j",
      (replicas) => {
        setHealthyProductionDeployment("s3");
        process.env.DEPLOYMENT_WEB_REPLICAS = replicas;
        expect(
          validateProductionSecrets().find((i) => i.name === "DEPLOYMENT_WEB_REPLICAS"),
        ).toBeDefined();
      },
    );

    it("rejects missing worker replica metadata", () => {
      setHealthyProductionDeployment("s3");
      delete process.env.DEPLOYMENT_WORKER_REPLICAS;
      expect(
        validateProductionSecrets().find((i) => i.name === "DEPLOYMENT_WORKER_REPLICAS"),
      ).toBeDefined();
    });

    it.each(["", "filesystem"])("rejects unsupported or empty storage driver %j", (driver) => {
      setHealthyProductionDeployment("s3");
      process.env.STORAGE_DRIVER = driver;
      expect(
        validateProductionSecrets().find((i) => i.name === "STORAGE_DRIVER"),
      ).toBeDefined();
    });

    it("does not let a non-production deployment profile bypass NODE_ENV production checks", () => {
      setHealthyProductionDeployment("s3");
      process.env.DEPLOYMENT_PROFILE = "staging";
      delete process.env.UPLOAD_MODE;
      expect(
        validateProductionSecrets().find((i) => i.name === "UPLOAD_MODE"),
      ).toBeDefined();
    });
  });

  // ────────────────────────────────────────────────────────────────
  // Task #130: refuse to boot when STORAGE_DRIVER=s3 in production
  // without an explicit UPLOAD_MODE choice
  // ────────────────────────────────────────────────────────────────
  describe("Task #130 — UPLOAD_MODE guard", () => {
    const origStorage = process.env.STORAGE_DRIVER;
    const origUpload = process.env.UPLOAD_MODE;
    const origKmsKey = process.env.S3_SSE_KMS_KEY_ID;
    const origEnvelope = process.env.ENVELOPE_ENCRYPTION_ENABLED;
    beforeEach(() => {
      process.env.NODE_ENV = "production";
      _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
      _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
      _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x;Database=q");
      delete process.env.STORAGE_DRIVER;
      delete process.env.UPLOAD_MODE;
      delete process.env.S3_SSE_KMS_KEY_ID;
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
    });
    afterEach(() => {
      if (origStorage === undefined) delete process.env.STORAGE_DRIVER;
      else process.env.STORAGE_DRIVER = origStorage;
      if (origUpload === undefined) delete process.env.UPLOAD_MODE;
      else process.env.UPLOAD_MODE = origUpload;
      if (origKmsKey === undefined) delete process.env.S3_SSE_KMS_KEY_ID;
      else process.env.S3_SSE_KMS_KEY_ID = origKmsKey;
      if (origEnvelope === undefined) delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      else process.env.ENVELOPE_ENCRYPTION_ENABLED = origEnvelope;
    });

    it("does not flag UPLOAD_MODE when STORAGE_DRIVER is unset (local default)", () => {
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
    });

    it("does not flag UPLOAD_MODE when STORAGE_DRIVER=local", () => {
      process.env.STORAGE_DRIVER = "local";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
    });

    it("flags missing UPLOAD_MODE when STORAGE_DRIVER=s3", () => {
      process.env.STORAGE_DRIVER = "s3";
      const issues = validateProductionSecrets();
      const issue = issues.find((i) => i.name === "UPLOAD_MODE");
      expect(issue).toBeDefined();
      expect(issue!.reason).toMatch(/server_mediated/);
      expect(issue!.reason).toMatch(/presigned_put_with_sse_kms/);
    });

    it("flags an unknown UPLOAD_MODE value when STORAGE_DRIVER=s3", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "presigned";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeDefined();
    });

    it("accepts UPLOAD_MODE=server_mediated when envelope encryption is enabled", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "server_mediated";
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
      expect(issues.find((i) => i.name === "S3_SSE_KMS_KEY_ID")).toBeUndefined();
      expect(issues.find((i) => i.name === "ENVELOPE_ENCRYPTION_ENABLED")).toBeUndefined();
    });

    it("flags missing ENVELOPE_ENCRYPTION_ENABLED when UPLOAD_MODE=server_mediated", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "server_mediated";
      delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      const issues = validateProductionSecrets();
      const issue = issues.find((i) => i.name === "ENVELOPE_ENCRYPTION_ENABLED");
      expect(issue).toBeDefined();
      expect(issue!.reason).toMatch(/server_mediated/);
      expect(issue!.reason).toMatch(/plaintext/);
    });

    it("flags falsy ENVELOPE_ENCRYPTION_ENABLED when UPLOAD_MODE=server_mediated", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "server_mediated";
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "false";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "ENVELOPE_ENCRYPTION_ENABLED")).toBeDefined();
    });

    it("does not require ENVELOPE_ENCRYPTION_ENABLED in presigned_put_with_sse_kms mode", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "presigned_put_with_sse_kms";
      process.env.S3_SSE_KMS_KEY_ID = "arn:aws:kms:us-east-1:123:key/abc";
      delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "ENVELOPE_ENCRYPTION_ENABLED")).toBeUndefined();
    });

    it("accepts UPLOAD_MODE=presigned_put_with_sse_kms when KMS key is set", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "presigned_put_with_sse_kms";
      process.env.S3_SSE_KMS_KEY_ID = "arn:aws:kms:us-east-1:123:key/abc";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
      expect(issues.find((i) => i.name === "S3_SSE_KMS_KEY_ID")).toBeUndefined();
    });

    it("flags missing S3_SSE_KMS_KEY_ID when UPLOAD_MODE=presigned_put_with_sse_kms", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "presigned_put_with_sse_kms";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "S3_SSE_KMS_KEY_ID")).toBeDefined();
    });

    it("UPLOAD_MODE is case-insensitive (matches the resolver)", () => {
      process.env.STORAGE_DRIVER = "s3";
      process.env.UPLOAD_MODE = "Server_Mediated";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
    });

    it("does not enforce UPLOAD_MODE outside production even when STORAGE_DRIVER=s3", () => {
      process.env.NODE_ENV = "development";
      process.env.STORAGE_DRIVER = "s3";
      const issues = validateProductionSecrets();
      expect(issues.find((i) => i.name === "UPLOAD_MODE")).toBeUndefined();
    });
  });

  // ────────────────────────────────────────────────────────────────
  // Task #124: refuse to boot in production with the inline worker
  // ────────────────────────────────────────────────────────────────
  it("flags WORKER_MODE=inline in production", () => {
    process.env.NODE_ENV = "production";
    process.env.WORKER_MODE = "inline";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    const issues = validateProductionSecrets();
    const issue = issues.find((i) => i.name === "WORKER_MODE");
    expect(issue).toBeDefined();
    expect(issue!.reason).toMatch(/external/);
    expect(issue!.reason).toMatch(/inline/);
    expect(issue!.reason).toMatch(/supervised/);
  });

  it("flags an unset WORKER_MODE in production (default is inline)", () => {
    process.env.NODE_ENV = "production";
    delete process.env.WORKER_MODE;
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    const issues = validateProductionSecrets();
    const issue = issues.find((i) => i.name === "WORKER_MODE");
    expect(issue).toBeDefined();
    expect(issue!.reason).toMatch(/<unset>/);
  });

  it("WORKER_MODE matching is case-insensitive ('External' is accepted)", () => {
    process.env.NODE_ENV = "production";
    process.env.WORKER_MODE = "External";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    expect(
      validateProductionSecrets().find((i) => i.name === "WORKER_MODE"),
    ).toBeUndefined();
  });

  it("accepts WORKER_MODE=supervised in production (app-managed worker child)", () => {
    process.env.NODE_ENV = "production";
    process.env.WORKER_MODE = "supervised";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    expect(
      validateProductionSecrets().find((i) => i.name === "WORKER_MODE"),
    ).toBeUndefined();
  });

  it("supervised acceptance is case-insensitive ('Supervised')", () => {
    process.env.NODE_ENV = "production";
    process.env.WORKER_MODE = "Supervised";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    _setSyncCacheForTest("MSSQL_CONNECTION_STRING", "Server=x");
    expect(
      validateProductionSecrets().find((i) => i.name === "WORKER_MODE"),
    ).toBeUndefined();
  });

  it("WORKER_MODE check is skipped outside production (dev defaults to inline)", () => {
    process.env.NODE_ENV = "development";
    process.env.WORKER_MODE = "inline";
    expect(validateProductionSecrets()).toEqual([]);
  });

  it("PORTAL_ONLY=true bypasses the WORKER_MODE guard (portal has no worker)", () => {
    process.env.NODE_ENV = "production";
    process.env.PORTAL_ONLY = "true";
    process.env.WORKER_MODE = "inline";
    _setSyncCacheForTest("SESSION_SECRET", "x".repeat(64));
    _setSyncCacheForTest("SHARED_GATE_PASSWORD", "x".repeat(20));
    expect(
      validateProductionSecrets().find((i) => i.name === "WORKER_MODE"),
    ).toBeUndefined();
  });
});
