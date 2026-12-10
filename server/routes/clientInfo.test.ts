import { describe, it, expect } from "vitest";
import type { Request } from "express";
import { getClientInfo } from "./clientInfo";

function mkReq(overrides: any = {}): Request {
  return {
    headers: {},
    socket: { remoteAddress: "10.0.0.1" },
    ip: undefined,
    user: undefined,
    ...overrides,
  } as unknown as Request;
}

describe("getClientInfo", () => {
  it("prefers X-Forwarded-For over req.ip / socket", () => {
    const ci = getClientInfo(mkReq({
      headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.99", "user-agent": "ua/1" },
      ip: "10.0.0.2",
    }));
    expect(ci.ipAddress).toBe("203.0.113.5");
    expect(ci.userAgent).toBe("ua/1");
  });

  it("falls back to req.ip then socket.remoteAddress", () => {
    expect(getClientInfo(mkReq({ ip: "10.0.0.7" })).ipAddress).toBe("10.0.0.7");
    expect(getClientInfo(mkReq()).ipAddress).toBe("10.0.0.1");
  });

  it("returns userId/username when authenticated, null when not", () => {
    const anon = getClientInfo(mkReq());
    expect(anon.userId).toBeNull();
    expect(anon.username).toBeNull();
    const auth = getClientInfo(mkReq({ user: { id: "u-1", username: "alice" } }));
    expect(auth.userId).toBe("u-1");
    expect(auth.username).toBe("alice");
  });

  it("uses 'unknown' sentinels when nothing is available", () => {
    const ci = getClientInfo({ headers: {}, socket: {}, user: undefined } as any);
    expect(ci.ipAddress).toBe("unknown");
    expect(ci.userAgent).toBe("unknown");
  });

  it("survives a bare { body } request without throwing (Task #114)", () => {
    let ci: any;
    expect(() => {
      ci = getClientInfo({ body: {} } as any);
    }).not.toThrow();
    expect(ci.ipAddress).toBe("unknown");
    expect(ci.userAgent).toBe("unknown");
    expect(ci.userId).toBeNull();
    expect(ci.username).toBeNull();
  });

  it("survives a request whose accessors throw (Task #114)", () => {
    const req: any = { body: {} };
    Object.defineProperty(req, "ip", {
      get() {
        throw new Error("boom");
      },
    });
    Object.defineProperty(req, "headers", {
      get() {
        throw new Error("boom");
      },
    });
    Object.defineProperty(req, "socket", {
      get() {
        throw new Error("boom");
      },
    });
    Object.defineProperty(req, "user", {
      get() {
        throw new Error("boom");
      },
    });
    let ci: any;
    expect(() => {
      ci = getClientInfo(req);
    }).not.toThrow();
    expect(ci.ipAddress).toBe("unknown");
    expect(ci.userAgent).toBe("unknown");
  });
});
