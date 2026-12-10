import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ThalesCipherTrustProvider } from "./provider";

describe("ThalesCipherTrustProvider", () => {
  const realFetch = global.fetch;
  let calls: Array<{ url: string; init: RequestInit }>;

  beforeEach(() => {
    calls = [];
  });
  afterEach(() => {
    global.fetch = realFetch;
    vi.unstubAllEnvs();
  });

  function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
    global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init: init ?? {} });
      return handler(url, init ?? {});
    }) as typeof fetch;
  }

  it("constructor refuses missing url/keyName/apiToken", () => {
    expect(
      () => new ThalesCipherTrustProvider({ url: "", keyName: "k", apiToken: "t" }),
    ).toThrow(/url is required/);
    expect(
      () => new ThalesCipherTrustProvider({ url: "https://x", keyName: "", apiToken: "t" }),
    ).toThrow(/keyName is required/);
    expect(
      () => new ThalesCipherTrustProvider({ url: "https://x", keyName: "k", apiToken: "" }),
    ).toThrow(/apiToken is required/);
  });

  it("wrap posts AES/KWP/NoPadding with bearer auth and returns composite uuid:version", async () => {
    mockFetch((url) => {
      expect(url).toBe("https://ct.example/v1/vault/keys2/vizshift-kek/wrap");
      return new Response(
        JSON.stringify({ material: "WRAPPED-BASE64", id: "abc-uuid", version: "7" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.example/",
      keyName: "vizshift-kek",
      apiToken: "TOKEN",
    });
    const dek = Buffer.alloc(32, 0xab);
    const wrapped = await p.wrap(dek);
    expect(wrapped.kekProvider).toBe("thales");
    expect(wrapped.kekVersion).toBe("abc-uuid:7");
    expect(wrapped.wrappedDek).toBe("WRAPPED-BASE64");
    const init = calls[0].init;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer TOKEN");
    const body = JSON.parse(init.body as string);
    expect(body.algorithm).toBe("AES/KWP/NoPadding");
    expect(body.material).toBe(dek.toString("base64"));
  });

  it("wrap refuses DEKs that are not 32 bytes (defensive length check)", async () => {
    mockFetch(
      () =>
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    );
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.example",
      keyName: "k",
      apiToken: "t",
    });
    await expect(p.wrap(Buffer.alloc(16))).rejects.toThrow(/must be 32 bytes/);
    expect(calls).toHaveLength(0);
  });

  it("unwrap parses composite kekVersion to target the wrapping key version", async () => {
    mockFetch((url, init) => {
      expect(url).toBe("https://ct.example/v1/vault/keys2/k/unwrap");
      const body = JSON.parse(init.body as string);
      expect(body.keyVersion).toBe("7");
      const dek = Buffer.alloc(32, 0xcd);
      return new Response(
        JSON.stringify({ material: dek.toString("base64") }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.example",
      keyName: "k",
      apiToken: "t",
    });
    const dek = await p.unwrap({ wrappedDek: "WRAPPED", kekVersion: "uuid-x:7" });
    expect(dek.length).toBe(32);
    expect(dek[0]).toBe(0xcd);
  });

  it("unwrap refuses material that decodes to anything other than 32 bytes", async () => {
    mockFetch(
      () =>
        new Response(JSON.stringify({ material: Buffer.alloc(16).toString("base64") }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.example",
      keyName: "k",
      apiToken: "t",
    });
    await expect(
      p.unwrap({ wrappedDek: "WRAPPED", kekVersion: "uuid:1" }),
    ).rejects.toThrow(/unexpected DEK length 16/);
  });

  it("non-2xx response surfaces as a thrown Error including the status code", async () => {
    mockFetch(() => new Response("forbidden", { status: 403 }));
    const p = new ThalesCipherTrustProvider({
      url: "https://ct.example",
      keyName: "k",
      apiToken: "t",
    });
    await expect(p.wrap(Buffer.alloc(32))).rejects.toThrow(/HTTP 403/);
  });
});
