/**
 * Task #86 — qlikSenseClient unit tests (mocked fetch).
 *
 * Covers the three error paths the visual-fidelity capture pipeline
 * relies on (auth, http, transport) plus the happy paths for
 * listSheets / fetchSheetThumbnail / listApps and the
 * `isAppCaptureEnabled` allowlist parser.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  QlikSenseClient,
  isAppCaptureEnabled,
  resolveQlikSenseConfig,
} from "./qlikSenseClient";

function mockResponse(init: {
  status?: number;
  ok?: boolean;
  json?: unknown;
  bytes?: Uint8Array;
}): Response {
  const status = init.status ?? 200;
  const ok = init.ok ?? (status >= 200 && status < 300);
  return {
    status,
    ok,
    json: async () => init.json ?? {},
    arrayBuffer: async () => (init.bytes ? init.bytes.buffer : new ArrayBuffer(0)),
  } as unknown as Response;
}

describe("resolveQlikSenseConfig", () => {
  const orig = { ...process.env };
  beforeEach(() => {
    delete process.env.QLIK_BASELINE_BASE_URL;
    delete process.env.QLIK_BASELINE_TOKEN;
    delete process.env.QLIK_BASELINE_TIMEOUT_MS;
  });
  afterEach(() => {
    process.env = { ...orig };
  });

  it("returns null when base URL is missing", () => {
    process.env.QLIK_BASELINE_TOKEN = "t";
    expect(resolveQlikSenseConfig()).toBeNull();
  });

  it("returns null when token is missing", () => {
    process.env.QLIK_BASELINE_BASE_URL = "https://x";
    expect(resolveQlikSenseConfig()).toBeNull();
  });

  it("strips trailing slash and applies default timeout", () => {
    process.env.QLIK_BASELINE_BASE_URL = "https://x/";
    process.env.QLIK_BASELINE_TOKEN = "t";
    expect(resolveQlikSenseConfig()).toEqual({ baseUrl: "https://x", token: "t", timeoutMs: 8000 });
  });

  it("respects override timeout", () => {
    process.env.QLIK_BASELINE_BASE_URL = "https://x";
    process.env.QLIK_BASELINE_TOKEN = "t";
    process.env.QLIK_BASELINE_TIMEOUT_MS = "1500";
    expect(resolveQlikSenseConfig()?.timeoutMs).toBe(1500);
  });
});

describe("QlikSenseClient.listSheets", () => {
  const cfg = { baseUrl: "https://x", token: "t", timeoutMs: 1000 };

  it("returns parsed sheets on 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        mockResponse({
          json: { data: [{ id: "s1", qMeta: { title: "Overview" } }, { qInfo: { qId: "s2" }, title: "Sales" }] },
        }),
      ),
    );
    const r = await new QlikSenseClient(cfg).listSheets("app1");
    expect(r).toEqual({ ok: true, data: [{ id: "s1", name: "Overview" }, { id: "s2", name: "Sales" }] });
  });

  it("classifies 401/403 as auth", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => mockResponse({ status: 401 })));
    const r = await new QlikSenseClient(cfg).listSheets("app1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("auth");
  });

  it("classifies 5xx as http", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => mockResponse({ status: 503 })));
    const r = await new QlikSenseClient(cfg).listSheets("app1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("http");
  });

  it("classifies network throw as transport", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    const r = await new QlikSenseClient(cfg).listSheets("app1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("transport");
  });

  it("filters out sheets missing id or name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        mockResponse({ json: { data: [{ id: "s1" }, { qMeta: { title: "Nameless" } }, { id: "s3", title: "Good" }] } }),
      ),
    );
    const r = await new QlikSenseClient(cfg).listSheets("app1");
    expect(r).toEqual({ ok: true, data: [{ id: "s3", name: "Good" }] });
  });
});

describe("QlikSenseClient.fetchSheetThumbnail", () => {
  const cfg = { baseUrl: "https://x", token: "t", timeoutMs: 1000 };

  it("returns Buffer on first-endpoint 200", async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    vi.stubGlobal("fetch", vi.fn(async () => mockResponse({ bytes: png })));
    const r = await new QlikSenseClient(cfg).fetchSheetThumbnail("app1", "s1");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toBeInstanceOf(Buffer);
  });

  it("falls back to legacy endpoint on first 404", async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => (call++ === 0 ? mockResponse({ status: 404 }) : mockResponse({ bytes: png }))),
    );
    const r = await new QlikSenseClient(cfg).fetchSheetThumbnail("app1", "s1");
    expect(r.ok).toBe(true);
  });

  it("returns ok=true with null when both endpoints 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => mockResponse({ status: 404 })));
    const r = await new QlikSenseClient(cfg).fetchSheetThumbnail("app1", "s1");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toBeNull();
  });

  it("propagates auth failure without falling back", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => mockResponse({ status: 403 })));
    const r = await new QlikSenseClient(cfg).fetchSheetThumbnail("app1", "s1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("auth");
  });
});

describe("QlikSenseClient.listApps", () => {
  const cfg = { baseUrl: "https://x", token: "t", timeoutMs: 1000 };

  it("parses items API response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        mockResponse({ json: { data: [{ resourceId: "a1", name: "Sales" }, { name: "missing-id" }] } }),
      ),
    );
    const r = await new QlikSenseClient(cfg).listApps();
    expect(r).toEqual({ ok: true, data: [{ id: "a1", name: "Sales" }] });
  });
});

describe("isAppCaptureEnabled", () => {
  it("allows when allowlist empty", () => {
    expect(isAppCaptureEnabled("a1", null)).toBe(true);
    expect(isAppCaptureEnabled("a1", "")).toBe(true);
    expect(isAppCaptureEnabled("a1", "   ")).toBe(true);
  });

  it("matches when app id present", () => {
    expect(isAppCaptureEnabled("a1", "a1,a2")).toBe(true);
    expect(isAppCaptureEnabled("a2", " a1 , a2 , a3 ")).toBe(true);
  });

  it("rejects when app id absent", () => {
    expect(isAppCaptureEnabled("a9", "a1,a2")).toBe(false);
  });
});
