import { describe, it, expect, beforeEach, afterAll } from "vitest";
import {
  fingerprintFor,
  isValidFingerprint,
  settingsKeyFor,
  createProbeCredentialIfAbsent,
  setProbeCredential,
  getProbeCredentialFor,
  getProbeCredentialByFingerprint,
  deleteProbeCredential,
  listProbeCredentials,
  canonicalizeFingerprint,
  extractCertificateNotAfter,
} from "./qvdProbeCredentials";
import { encryptSecret } from "./secretCrypto";
import { storage } from "../storage";

const origSecret = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = "a".repeat(32);

afterAll(() => {
  if (origSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = origSecret;
});

// Lightweight in-memory app_settings stub. Each test patches the four
// methods qvdProbeCredentials touches so we don't need the real DB.
const store = new Map<string, { value: string; updatedAt: Date; updatedBy: string | null }>();
const orig = {
  getAppSetting: storage.getAppSetting,
  setAppSetting: storage.setAppSetting,
  createAppSettingIfAbsent: storage.createAppSettingIfAbsent,
  deleteAppSetting: storage.deleteAppSetting,
  listAppSettingsWithPrefix: storage.listAppSettingsWithPrefix,
};

beforeEach(() => {
  store.clear();
  storage.getAppSetting = (async (key: string) => {
    const r = store.get(key);
    return r ? { key, ...r } : undefined;
  }) as any;
  storage.setAppSetting = (async (key: string, value: string, updatedBy: string | null) => {
    store.set(key, { value, updatedAt: new Date(), updatedBy });
  }) as any;
  storage.createAppSettingIfAbsent = (async (
    key: string,
    value: string,
    updatedBy: string | null,
  ) => {
    if (store.has(key)) return false;
    store.set(key, { value, updatedAt: new Date(), updatedBy });
    return true;
  }) as any;
  storage.deleteAppSetting = (async (key: string) => {
    return store.delete(key);
  }) as any;
  storage.listAppSettingsWithPrefix = (async (prefix: string) => {
    const out: Array<{ key: string; value: string; updatedAt: Date; updatedBy: string | null }> = [];
    for (const [key, v] of store) {
      if (key.startsWith(prefix)) out.push({ key, ...v });
    }
    return out;
  }) as any;
});

afterAll(() => {
  storage.getAppSetting = orig.getAppSetting;
  storage.setAppSetting = orig.setAppSetting;
  storage.createAppSettingIfAbsent = orig.createAppSettingIfAbsent;
  storage.deleteAppSetting = orig.deleteAppSetting;
  storage.listAppSettingsWithPrefix = orig.listAppSettingsWithPrefix;
});

// ─── Fabric sign-in modes (Task #418) ────────────────────────────────
describe("fabric authMode / certificatePem storage (Task #418)", () => {
  const FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";
  const CFG = { server: "ws.datawarehouse.fabric.microsoft.com", table: "T" };
  const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";

  it("stores authMode + trimmed PEM; summary exposes mode + hasCertificate but never the PEM", async () => {
    await setProbeCredential(
      FP,
      {
        user: "client-id",
        password: "",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: `  ${PEM}  `,
      },
      "admin",
    );
    const cred = await getProbeCredentialFor("fabric_warehouse", CFG);
    expect(cred?.authMode).toBe("certificate");
    expect(cred?.certificatePem).toBe(PEM);
    const list = await listProbeCredentials();
    const row = list.find((c) => c.fingerprint === FP)!;
    expect(row.authMode).toBe("certificate");
    expect(row.hasCertificate).toBe(true);
    expect(JSON.stringify(row)).not.toContain("BEGIN CERTIFICATE");
  });

  it("legacy fabric rows list as client_secret; non-fabric rows as null", async () => {
    await setProbeCredential(FP, { user: "cid", password: "sec", tenantId: "tid" }, null);
    await setProbeCredential("sql_server:db01:1433", { user: "u", password: "p" }, null);
    const list = await listProbeCredentials();
    const fabric = list.find((c) => c.fingerprint === FP)!;
    const sql = list.find((c) => c.kind === "sql_server")!;
    expect(fabric.authMode).toBe("client_secret");
    expect(fabric.hasCertificate).toBe(false);
    expect(sql.authMode).toBeNull();
    expect(sql.hasCertificate).toBe(false);
  });

  it("default_azure stores empty user/password and round-trips the mode", async () => {
    await setProbeCredential(FP, { user: "", password: "", authMode: "default_azure" }, null);
    const cred = await getProbeCredentialFor("fabric_warehouse", CFG);
    expect(cred?.authMode).toBe("default_azure");
    expect(cred?.user).toBe("");
    expect(cred?.password).toBe("");
    expect(cred?.certificatePem).toBeUndefined();
  });
});

// ─── Certificate expiry extraction (Task #433) ───────────────────────
// Real self-signed test certificates (PUBLIC material only — the paired
// private keys were never checked in; bundles below use the repo's
// clearly-fake key block instead). Deliberately dated far in the future
// so these tests never age into failure:
//   TEST_CERT_2126 notAfter = 2126-07-28T12:21:09.000Z
//   TEST_CERT_2076 notAfter = 2076-08-08T12:21:09.000Z
const TEST_CERT_2126 =
  "-----BEGIN CERTIFICATE-----\nMIIBjDCCATGgAwIBAgIUNEUpc9qiihLKeNH/5rFQiWrQBmEwCgYIKoZIzj0EAwIw\nGjEYMBYGA1UEAwwPdml6c2hpZnQtdGVzdC1hMCAXDTI2MDgyMTEyMjEwOVoYDzIx\nMjYwNzI4MTIyMTA5WjAaMRgwFgYDVQQDDA92aXpzaGlmdC10ZXN0LWEwWTATBgcq\nhkjOPQIBBggqhkjOPQMBBwNCAARd1M/Ugd/cgaumUacYEFHRH5jCn4nTWpBfsq9X\nXt9pDqjLGHA9mGCSl8j4NMUMrqjDRt2K6Wmlu7V6V1rfKUhMo1MwUTAdBgNVHQ4E\nFgQU5qR9gXOxoEJZOjOJvbbtsaYDSJ8wHwYDVR0jBBgwFoAU5qR9gXOxoEJZOjOJ\nvbbtsaYDSJ8wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNJADBGAiEAscVD\n6EzR8wq7Q4Ndj6aRtQlo0pySliMEudEUFQa2FeYCIQDDHSocXu8H/ywdEepo58MQ\nJudWQOdL8ZmzQfC671gEmQ==\n-----END CERTIFICATE-----";
const TEST_CERT_2126_NOT_AFTER = "2126-07-28T12:21:09.000Z";
const TEST_CERT_2076 =
  "-----BEGIN CERTIFICATE-----\nMIIBijCCATGgAwIBAgIUTCINzkCXIgJsGSlw5/JeIbLFGJowCgYIKoZIzj0EAwIw\nGjEYMBYGA1UEAwwPdml6c2hpZnQtdGVzdC1iMCAXDTI2MDgyMTEyMjEwOVoYDzIw\nNzYwODA4MTIyMTA5WjAaMRgwFgYDVQQDDA92aXpzaGlmdC10ZXN0LWIwWTATBgcq\nhkjOPQIBBggqhkjOPQMBBwNCAAQuirwYjCTtkaPiK8sCStn9tTekPZkjKphhFLAc\nukyTrFNG+OXOiB+/eBzZNooxspGCja3e50zRJj8foTYCFtXno1MwUTAdBgNVHQ4E\nFgQUDpAzRf7WpP7pe603NTBfg/AfWhwwHwYDVR0jBBgwFoAUDpAzRf7WpP7pe603\nNTBfg/AfWhwwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNHADBEAiBdoQsC\nim1dAjECgYJSFlNM6rJWfaHE9WOlpfnyYaJ14QIgMQVx0dUGXke5B2yZG4zATpZe\nyRXtqgreh/4yF3w1TAw=\n-----END CERTIFICATE-----";
const TEST_CERT_2076_NOT_AFTER = "2076-08-08T12:21:09.000Z";
const FAKE_KEY_BLOCK = "-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----";

describe("extractCertificateNotAfter (Task #433)", () => {
  it("extracts notAfter from a single certificate", () => {
    expect(extractCertificateNotAfter(TEST_CERT_2126)).toEqual({
      ok: true,
      notAfter: TEST_CERT_2126_NOT_AFTER,
    });
  });

  it("ignores key blocks in a cert+key bundle — expiry comes from the certificate", () => {
    const bundle = `${TEST_CERT_2126}\n${FAKE_KEY_BLOCK}`;
    expect(extractCertificateNotAfter(bundle)).toEqual({
      ok: true,
      notAfter: TEST_CERT_2126_NOT_AFTER,
    });
  });

  it("multiple certificates: the EARLIEST expiry wins (chain lapses at its weakest link)", () => {
    const chain = `${TEST_CERT_2126}\n${TEST_CERT_2076}\n${FAKE_KEY_BLOCK}`;
    expect(extractCertificateNotAfter(chain)).toEqual({
      ok: true,
      notAfter: TEST_CERT_2076_NOT_AFTER,
    });
  });

  it("errors when the bundle has only key material — message names the gap, no PEM echo", () => {
    const res = extractCertificateNotAfter(FAKE_KEY_BLOCK);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/no certificate block/i);
      expect(res.error).not.toContain("KEY");
      expect(res.error).not.toContain("BEGIN");
    }
  });

  it("errors on a corrupt certificate block — even when a valid one is also present", () => {
    const corrupt = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
    const alone = extractCertificateNotAfter(corrupt);
    expect(alone.ok).toBe(false);
    if (!alone.ok) {
      expect(alone.error).toMatch(/not a valid X\.509/i);
      expect(alone.error).not.toContain("MIIB");
    }
    // Strictness: one bad link in a pasted chain is a bad paste, not a
    // partial success — reject so the admin re-exports a clean bundle.
    const mixed = extractCertificateNotAfter(`${TEST_CERT_2126}\n${corrupt}`);
    expect(mixed.ok).toBe(false);
  });
});

describe("certificateNotAfter stamping + summaries (Task #433)", () => {
  const FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";
  const CFG = { server: "ws.datawarehouse.fabric.microsoft.com", table: "T" };

  it("setProbeCredential stamps the expiry from the PEM on every write", async () => {
    await setProbeCredential(
      FP,
      {
        user: "client-id",
        password: "",
        tenantId: "tid",
        authMode: "certificate",
        certificatePem: `${TEST_CERT_2126}\n${FAKE_KEY_BLOCK}`,
      },
      "admin",
    );
    const cred = await getProbeCredentialFor("fabric_warehouse", CFG);
    expect(cred?.certificateNotAfter).toBe(TEST_CERT_2126_NOT_AFTER);
    const row = (await listProbeCredentials()).find((c) => c.fingerprint === FP)!;
    expect(row.certificateNotAfter).toBe(TEST_CERT_2126_NOT_AFTER);
    expect(row.hasCertificate).toBe(true);
    // Never-echo invariant stays intact with the new field present.
    expect(JSON.stringify(row)).not.toContain("BEGIN CERTIFICATE");
    expect(JSON.stringify(row)).not.toContain("MIIBjDCC");
  });

  it("recomputes from the PEM — a spoofed caller-supplied date cannot survive", async () => {
    await setProbeCredential(
      FP,
      {
        user: "client-id",
        password: "",
        tenantId: "tid",
        authMode: "certificate",
        certificatePem: TEST_CERT_2076,
        // Caller lies: claims the 2126 date for a 2076 certificate.
        certificateNotAfter: TEST_CERT_2126_NOT_AFTER,
      },
      "admin",
    );
    const cred = await getProbeCredentialFor("fabric_warehouse", CFG);
    expect(cred?.certificateNotAfter).toBe(TEST_CERT_2076_NOT_AFTER);
  });

  it("carry-over shape: re-storing a stored cred under a new fingerprint keeps the expiry", async () => {
    await setProbeCredential(
      FP,
      {
        user: "client-id",
        password: "",
        tenantId: "tid",
        authMode: "certificate",
        certificatePem: TEST_CERT_2076,
      },
      "admin",
    );
    const cred = (await getProbeCredentialFor("fabric_warehouse", CFG))!;
    const FP2 = "fabric_warehouse:other.datawarehouse.fabric.microsoft.com:1433";
    await setProbeCredential(FP2, cred, "admin");
    const row = (await listProbeCredentials()).find((c) => c.fingerprint === FP2)!;
    expect(row.certificateNotAfter).toBe(TEST_CERT_2076_NOT_AFTER);
  });

  it("legacy rows without a stored date get a lazy derive from their PEM at list time", async () => {
    // Write the blob the pre-#433 way: PEM present, no certificateNotAfter.
    store.set(settingsKeyFor(FP), {
      value: encryptSecret(
        JSON.stringify({
          user: "client-id",
          password: "",
          tenantId: "tid",
          authMode: "certificate",
          certificatePem: TEST_CERT_2076,
        }),
      ),
      updatedAt: new Date(),
      updatedBy: null,
    });
    const row = (await listProbeCredentials()).find((c) => c.fingerprint === FP)!;
    expect(row.certificateNotAfter).toBe(TEST_CERT_2076_NOT_AFTER);
  });

  it("unparseable legacy PEM lists as null expiry — no fabricated date, row still visible", async () => {
    store.set(settingsKeyFor(FP), {
      value: encryptSecret(
        JSON.stringify({
          user: "client-id",
          password: "",
          tenantId: "tid",
          authMode: "certificate",
          certificatePem: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
        }),
      ),
      updatedAt: new Date(),
      updatedBy: null,
    });
    const row = (await listProbeCredentials()).find((c) => c.fingerprint === FP)!;
    expect(row.hasCertificate).toBe(true);
    expect(row.certificateNotAfter).toBeNull();
  });

  it("non-certificate rows list certificateNotAfter as null", async () => {
    await setProbeCredential("sql_server:db01:1433", { user: "u", password: "p" }, null);
    const row = (await listProbeCredentials()).find(
      (c) => c.fingerprint === "sql_server:db01:1433",
    )!;
    expect(row.certificateNotAfter).toBeNull();
  });
});

describe("fingerprintFor", () => {
  it("derives kind:host:port for sql_server with default port", () => {
    expect(fingerprintFor("sql_server", { server: "Warehouse", table: "t" })).toBe(
      "sql_server:warehouse:1433",
    );
  });
  it("uses configured port from server field", () => {
    expect(fingerprintFor("postgres", { server: "db,5444", table: "t" })).toBe(
      "postgres:db:5444",
    );
  });
  it("returns null for non-DB kinds", () => {
    expect(fingerprintFor("csv", { filePath: "/x.csv" })).toBeNull();
    expect(fingerprintFor("parquet", { filePath: "/x.parquet" })).toBeNull();
    expect(fingerprintFor("odbc", { dsn: "D" })).toBeNull();
  });
  it("returns TNS-form fingerprint for TNS-only oracle (Task #63)", () => {
    expect(fingerprintFor("oracle", { tnsName: "PROD" })).toBe(
      "oracle:tns:prod:0",
    );
  });
  it("returns null when oracle has neither tnsName nor server", () => {
    expect(fingerprintFor("oracle", {})).toBeNull();
  });
  it("Task #63: returns null for descriptor-shaped oracle tnsName (alias-only key)", () => {
    expect(
      fingerprintFor("oracle", {
        tnsName:
          "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=edw)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCLPDB1)))",
      }),
    ).toBeNull();
  });
  it("Task #63: alias-shape tnsName with dots/underscores/dashes is allowed", () => {
    expect(fingerprintFor("oracle", { tnsName: "EDW_PROD.world-1" })).toBe(
      "oracle:tns:edw_prod.world-1:0",
    );
  });
});

describe("fingerprintFor — fabric_warehouse (Entra SP probe)", () => {
  it("derives fabric_warehouse:<endpoint>:1433 with default port, lowercased", () => {
    expect(
      fingerprintFor("fabric_warehouse", {
        server: "Abc123.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
      }),
    ).toBe("fabric_warehouse:abc123.datawarehouse.fabric.microsoft.com:1433");
  });
});

describe("probe credential round-trip — fabric tenantId", () => {
  it("persists and returns tenantId; summaries report hasTenantId", async () => {
    const fp = "fabric_warehouse:abc.datawarehouse.fabric.microsoft.com:1433";
    await setProbeCredential(
      fp,
      { user: "client-id", password: "s3cret", tenantId: "11111111-2222-3333-4444-555555555555" },
      "admin",
    );
    const cred = await getProbeCredentialFor("fabric_warehouse", {
      server: "abc.datawarehouse.fabric.microsoft.com",
    });
    expect(cred?.user).toBe("client-id");
    expect(cred?.tenantId).toBe("11111111-2222-3333-4444-555555555555");

    await setProbeCredential("sql_server:db01.corp:1433", { user: "u", password: "p" }, "admin");
    const all = await listProbeCredentials();
    expect(all.find((c) => c.fingerprint === fp)?.hasTenantId).toBe(true);
    expect(all.find((c) => c.fingerprint === "sql_server:db01.corp:1433")?.hasTenantId).toBe(false);
  });
});

describe("isValidFingerprint", () => {
  it("accepts well-formed fingerprints", () => {
    expect(isValidFingerprint("sql_server:warehouse:1433")).toBe(true);
    expect(isValidFingerprint("postgres:db.example.com:5432")).toBe(true);
  });
  it("rejects malformed input", () => {
    expect(isValidFingerprint("")).toBe(false);
    expect(isValidFingerprint("nope")).toBe(false);
    expect(isValidFingerprint("sql_server:host")).toBe(false);
    expect(isValidFingerprint("sql_server:host:abc")).toBe(false);
    expect(isValidFingerprint("a".repeat(300))).toBe(false);
  });
});

describe("settingsKeyFor", () => {
  it("namespaces under qvdProbeCredentials.", () => {
    expect(settingsKeyFor("sql_server:h:1433")).toBe(
      "qvdProbeCredentials.sql_server:h:1433",
    );
  });
});

describe("set/get/delete probe credential round-trip", () => {
  it("create-if-absent encrypts once and never overwrites the winner", async () => {
    const fingerprint = "sql_server:race.example.com:1433";
    expect(
      await createProbeCredentialIfAbsent(
        fingerprint,
        { user: "winner", password: "winner-secret" },
        "alice",
      ),
    ).toBe(true);
    expect(
      await createProbeCredentialIfAbsent(
        fingerprint,
        { user: "loser", password: "loser-secret" },
        "bob",
      ),
    ).toBe(false);
    expect(await getProbeCredentialByFingerprint(fingerprint)).toEqual({
      user: "winner",
      password: "winner-secret",
    });
  });

  it("encrypts on set and decrypts on get", async () => {
    await setProbeCredential(
      "sql_server:warehouse:1433",
      { user: "ro_probe", password: "s3cr3t!", database: "EDW" },
      "alice",
    );
    const stored = store.get("qvdProbeCredentials.sql_server:warehouse:1433");
    expect(stored).toBeDefined();
    // ciphertext is base64 — must NOT contain the plaintext password.
    expect(stored!.value).not.toContain("s3cr3t!");
    expect(stored!.updatedBy).toBe("alice");

    const got = await getProbeCredentialFor("sql_server", { server: "warehouse", table: "t" });
    expect(got).toEqual({ user: "ro_probe", password: "s3cr3t!", database: "EDW" });
  });
  it("getProbeCredentialFor returns null when no row", async () => {
    expect(await getProbeCredentialFor("sql_server", { server: "missing", table: "t" })).toBeNull();
  });
  it("getProbeCredentialFor returns null when fingerprint cannot be derived", async () => {
    expect(await getProbeCredentialFor("csv", { filePath: "/x.csv" })).toBeNull();
  });
  it("getProbeCredentialFor returns null when stored value is undecryptable", async () => {
    store.set("qvdProbeCredentials.sql_server:warehouse:1433", {
      value: "garbage-not-base64",
      updatedAt: new Date(),
      updatedBy: null,
    });
    expect(
      await getProbeCredentialFor("sql_server", { server: "warehouse", table: "t" }),
    ).toBeNull();
  });
  it("getProbeCredentialFor returns null when payload shape is wrong", async () => {
    store.set("qvdProbeCredentials.sql_server:warehouse:1433", {
      value: encryptSecret(JSON.stringify({ notUser: 1 })),
      updatedAt: new Date(),
      updatedBy: null,
    });
    expect(
      await getProbeCredentialFor("sql_server", { server: "warehouse", table: "t" }),
    ).toBeNull();
  });
  it("strictly rejects hostile persisted fields for entry and fingerprint lookups", async () => {
    store.set("qvdProbeCredentials.sql_server:warehouse:1433", {
      value: encryptSecret(
        JSON.stringify({
          user: "reader",
          password: "secret",
          trustServerCertificate: "false",
          unexpected: "hostile",
        }),
      ),
      updatedAt: new Date(),
      updatedBy: null,
    });

    expect(
      await getProbeCredentialFor("sql_server", {
        server: "warehouse",
        table: "t",
      }),
    ).toBeNull();
    expect(
      await getProbeCredentialByFingerprint(
        "sql_server:warehouse:1433",
      ),
    ).toBeNull();
  });
  it("delete removes the row", async () => {
    await setProbeCredential(
      "sql_server:h:1433",
      { user: "u", password: "p" },
      null,
    );
    await deleteProbeCredential("sql_server:h:1433");
    expect(store.size).toBe(0);
  });
  it("set rejects invalid fingerprint", async () => {
    await expect(
      setProbeCredential("not-a-fp", { user: "u", password: "p" }, null),
    ).rejects.toThrow(/fingerprint/);
  });
  it("delete rejects invalid fingerprint", async () => {
    await expect(deleteProbeCredential("nope")).rejects.toThrow(/fingerprint/);
  });
  it("persists trustServerCertificate flag and returns it on get", async () => {
    await setProbeCredential(
      "sql_server:warehouse:1433",
      { user: "u", password: "p", trustServerCertificate: true },
      null,
    );
    const got = await getProbeCredentialFor("sql_server", { server: "warehouse", table: "t" });
    expect(got).toEqual({ user: "u", password: "p", trustServerCertificate: true });
  });
  it("omits trustServerCertificate when false (default-secure)", async () => {
    await setProbeCredential("sql_server:h:1433", { user: "u", password: "p" }, null);
    const got = await getProbeCredentialFor("sql_server", { server: "h", table: "t" });
    expect(got).toEqual({ user: "u", password: "p" });
  });
  it("canonicalizes mixed-case host on write so lookup matches", async () => {
    await setProbeCredential(
      "sql_server:DB01.Corp:1433",
      { user: "u", password: "p" },
      null,
    );
    // Stored under the lowercased fingerprint that fingerprintFor produces.
    expect(store.has("qvdProbeCredentials.sql_server:db01.corp:1433")).toBe(true);
    expect(store.has("qvdProbeCredentials.sql_server:DB01.Corp:1433")).toBe(false);
    const got = await getProbeCredentialFor("sql_server", { server: "DB01.Corp", table: "t" });
    expect(got).toEqual({ user: "u", password: "p" });
  });
  it("delete also canonicalizes the fingerprint", async () => {
    await setProbeCredential("sql_server:h:1433", { user: "u", password: "p" }, null);
    await deleteProbeCredential("sql_server:H:1433");
    expect(store.size).toBe(0);
  });
});

describe("canonicalizeFingerprint", () => {
  it("lowercases kind and host, preserves port", () => {
    expect(canonicalizeFingerprint("SQL_SERVER:DB01.Corp:1433")).toBe(
      "sql_server:db01.corp:1433",
    );
  });
  it("returns input unchanged when shape doesn't match", () => {
    expect(canonicalizeFingerprint("not-a-fingerprint")).toBe("not-a-fingerprint");
  });
});

describe("listProbeCredentials", () => {
  it("returns sorted summaries with no password", async () => {
    await setProbeCredential(
      "sql_server:beta:1433",
      { user: "u2", password: "p2", database: "DB" },
      "alice",
    );
    await setProbeCredential(
      "postgres:alpha:5432",
      { user: "u1", password: "p1" },
      "bob",
    );
    const list = await listProbeCredentials();
    expect(list.map((r) => r.fingerprint)).toEqual([
      "postgres:alpha:5432",
      "sql_server:beta:1433",
    ]);
    expect(list[0]).toMatchObject({
      kind: "postgres",
      host: "alpha",
      port: 5432,
      user: "u1",
      hasDatabase: false,
      updatedBy: "bob",
    });
    expect(list[1]).toMatchObject({
      kind: "sql_server",
      host: "beta",
      port: 1433,
      user: "u2",
      hasDatabase: true,
    });
    // No `password` field anywhere in the response.
    expect(JSON.stringify(list)).not.toContain("p1");
    expect(JSON.stringify(list)).not.toContain("p2");
  });
  it("surfaces undecryptable rows with sentinel user", async () => {
    store.set("qvdProbeCredentials.sql_server:warehouse:1433", {
      value: "not-decryptable",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const list = await listProbeCredentials();
    expect(list[0].user).toBe("<undecryptable>");
  });
  it("ignores keys in the prefix that aren't valid fingerprints", async () => {
    store.set("qvdProbeCredentials.bogus", {
      value: "x",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const list = await listProbeCredentials();
    expect(list).toEqual([]);
  });
});
