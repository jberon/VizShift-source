/**
 * Task #128 — unit tests for the Qlik Engine WebSocket JSON-RPC
 * client. Spins up an in-process `ws` server that scripts the
 * `OpenDoc → CreateSessionObject → GetHyperCubeData` flow so we can
 * lock the wire format and the failure-mode mapping without touching
 * a real Qlik tenant.
 */
import { describe, it, expect, afterEach } from "vitest";
import { WebSocketServer } from "ws";
import { AddressInfo } from "node:net";
import {
  QlikEngineClient,
  buildFilteredMeasureExpression,
  encodeSetAnalysisValue,
  resolveQlikEngineConfig,
} from "./qlikEngineClient";

interface ScriptedReply {
  match: (env: { method?: string; handle?: number }) => boolean;
  reply: (id: number) => Record<string, unknown>;
}

function startMockEngine(scripts: ScriptedReply[], opts?: { rejectHandshake?: number }) {
  const wss = new WebSocketServer({ port: 0 });
  if (opts?.rejectHandshake) {
    wss.on("headers", () => {/* no-op */});
    wss.on("connection", (ws, req) => {
      // Force-close with an HTTP-style status by using the underlying
      // socket. ws v8 doesn't expose this nicely, so emulate by
      // closing immediately — the client then surfaces `transport`.
      ws.close(1006);
    });
  } else {
    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const env = JSON.parse(raw.toString()) as { id: number; method: string; handle: number };
        const script = scripts.find((s) => s.match(env));
        if (script) {
          ws.send(JSON.stringify({ jsonrpc: "2.0", id: env.id, ...script.reply(env.id) }));
        }
      });
    });
  }
  const port = (wss.address() as AddressInfo).port;
  return {
    wsUrl: `ws://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => wss.close(() => r())),
  };
}

describe("encodeSetAnalysisValue", () => {
  it("emits empty set for null", () => expect(encodeSetAnalysisValue(null)).toBe(""));
  it("emits bare numeric for finite numbers", () => expect(encodeSetAnalysisValue(42)).toBe("42"));
  it("emits empty for non-finite numbers", () => expect(encodeSetAnalysisValue(NaN)).toBe(""));
  it("single-quotes strings + doubles embedded quotes", () =>
    expect(encodeSetAnalysisValue("O'Brien")).toBe("'O''Brien'"));
});

describe("buildFilteredMeasureExpression", () => {
  it("returns bare =expr for empty dim tuple", () => {
    expect(buildFilteredMeasureExpression("Sum(Sales)", [])).toBe("=Sum(Sales)");
  });
  it("injects set into outermost aggregation", () => {
    expect(
      buildFilteredMeasureExpression("Sum(Sales)", [{ field: "Region", value: "East" }]),
    ).toBe("=Sum({<[Region]={'East'}>} Sales)");
  });
  it("strips leading = from input", () => {
    expect(
      buildFilteredMeasureExpression("=Sum(Sales)", [{ field: "Year", value: 2024 }]),
    ).toContain("Sum({<[Year]={2024}>}");
  });
  it("falls back to wrapping non-aggregating expressions", () => {
    const r = buildFilteredMeasureExpression("Sales*1.1", [{ field: "R", value: "E" }]);
    expect(r).toBe("=Sum({<[R]={'E'}>} Sales*1.1)");
  });
});

describe("resolveQlikEngineConfig", () => {
  const env = process.env;
  afterEach(() => {
    process.env = { ...env };
  });
  it("returns null without base url", () => {
    delete process.env.QLIK_BASELINE_BASE_URL;
    delete process.env.QLIK_ENGINE_WS_URL;
    expect(resolveQlikEngineConfig()).toBeNull();
  });
  it("rewrites https→wss", () => {
    process.env.QLIK_BASELINE_BASE_URL = "https://qlik.example.com/";
    expect(resolveQlikEngineConfig()?.wsUrl).toBe("wss://qlik.example.com");
  });
  it("rewrites http→ws", () => {
    process.env.QLIK_BASELINE_BASE_URL = "http://qlik.example.com";
    expect(resolveQlikEngineConfig()?.wsUrl).toBe("ws://qlik.example.com");
  });
});

describe("QlikEngineClient.evaluateMeasure", () => {
  let server: { wsUrl: string; close: () => Promise<void> } | null = null;
  afterEach(async () => {
    if (server) await server.close();
    server = null;
  });

  it("returns numeric value on happy-path JSON-RPC flow", async () => {
    server = startMockEngine([
      {
        match: (e) => e.method === "OpenDoc",
        reply: () => ({ result: { qReturn: { qHandle: 7 } } }),
      },
      {
        match: (e) => e.method === "CreateSessionObject",
        reply: () => ({ result: { qReturn: { qHandle: 11 } } }),
      },
      {
        match: (e) => e.method === "GetHyperCubeData",
        reply: () => ({
          result: {
            qDataPages: [{ qMatrix: [[{ qNum: 12345.67, qText: "12,345.67" }]] }],
          },
        }),
      },
      {
        match: (e) => e.method === "DestroySessionObject",
        reply: () => ({ result: {} }),
      },
    ]);
    const client = new QlikEngineClient({ wsUrl: server.wsUrl, token: null, timeoutMs: 5000 });
    const r = await client.evaluateMeasure({
      qlikAppId: "app-1",
      measureExpression: "Sum(Sales)",
      dimensions: [{ field: "Region", value: "East" }],
    });
    expect(r).toEqual({ ok: true, value: 12345.67 });
  });

  it("returns ok:true value:null when matrix is empty", async () => {
    server = startMockEngine([
      { match: (e) => e.method === "OpenDoc", reply: () => ({ result: { qReturn: { qHandle: 1 } } }) },
      { match: (e) => e.method === "CreateSessionObject", reply: () => ({ result: { qReturn: { qHandle: 2 } } }) },
      { match: (e) => e.method === "GetHyperCubeData", reply: () => ({ result: { qDataPages: [{ qMatrix: [] }] } }) },
      { match: (e) => e.method === "DestroySessionObject", reply: () => ({ result: {} }) },
    ]);
    const client = new QlikEngineClient({ wsUrl: server.wsUrl, token: null, timeoutMs: 5000 });
    const r = await client.evaluateMeasure({
      qlikAppId: "app-1",
      measureExpression: "Sum(Sales)",
      dimensions: [],
    });
    expect(r).toEqual({ ok: true, value: null });
  });

  it("maps engine error to {ok:false, reason:'http'}", async () => {
    server = startMockEngine([
      {
        match: (e) => e.method === "OpenDoc",
        reply: () => ({ error: { code: 1003, message: "App not found" } }),
      },
    ]);
    const client = new QlikEngineClient({ wsUrl: server.wsUrl, token: null, timeoutMs: 5000 });
    const r = await client.evaluateMeasure({
      qlikAppId: "missing",
      measureExpression: "Sum(Sales)",
      dimensions: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("http");
      expect(r.message).toContain("App not found");
    }
  });

  it("returns timeout when engine never responds", async () => {
    // Mock server that accepts the connection but never replies to messages.
    const wss = new WebSocketServer({ port: 0 });
    wss.on("connection", () => {
      /* swallow — never reply */
    });
    const port = (wss.address() as AddressInfo).port;
    const client = new QlikEngineClient({ wsUrl: `ws://127.0.0.1:${port}`, token: null, timeoutMs: 100 });
    const r = await client.evaluateMeasure({
      qlikAppId: "app-1",
      measureExpression: "Sum(Sales)",
      dimensions: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("timeout");
    await new Promise<void>((res) => wss.close(() => res()));
  });

  it("returns transport when handshake fails (server closed)", async () => {
    const client = new QlikEngineClient({
      wsUrl: "ws://127.0.0.1:1", // unbound port
      token: null,
      timeoutMs: 1000,
    });
    const r = await client.evaluateMeasure({
      qlikAppId: "app-1",
      measureExpression: "Sum(Sales)",
      dimensions: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("transport");
  });
});
